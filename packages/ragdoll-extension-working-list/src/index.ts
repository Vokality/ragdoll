/**
 * Working list — a short ranked snapshot the agent fills, then shows as a card.
 *
 * Tools:
 * - working_list_set_items: Replace the list (at most five items)
 * - working_list_remove_item: Drop one item after it is handled
 * - working_list_clear: Empty the list
 * - working_list_get: Read the current snapshot
 *
 * Selecting an item publishes list.item.selected with start-turn.
 */

import {
  createExtension as defineExtension,
  createOperationQueue,
  z,
  type ExtensionHostEnvironment,
  type ExtensionRuntimeContribution,
  type ExtensionTool,
  type JsonObject,
  type RagdollExtension,
  type ToolParameterSchema,
  type ToolResult,
} from "@vokality/ragdoll-extensions";
import {
  createSlotState,
  type SlotState,
} from "@vokality/ragdoll-extensions/slots";
import {
  checkItemArgsSchema,
  checkItemParameters,
  emptyArgsSchema,
  emptyParameters,
  emptyWorkingListState,
  removeItemArgsSchema,
  removeItemParameters,
  setItemsArgsSchema,
  setItemsParameters,
  workingListStateSchema,
  type WorkingListItem,
  type WorkingListState,
} from "./working-list-state.js";

export {
  DEFAULT_WORKING_LIST_TITLE,
  MAX_WORKING_LIST_ITEMS,
  checkItemArgsSchema,
  emptyWorkingListState,
  removeItemArgsSchema,
  setItemsArgsSchema,
  workingListItemSchema,
  workingListStateSchema,
} from "./working-list-state.js";
export type {
  WorkingListItem,
  WorkingListState,
} from "./working-list-state.js";

const DEFAULT_EXTENSION_ID = "working-list";
const DEFAULT_STORAGE_KEY = "state";
const REQUIRED_HOST_CAPABILITIES = [
  "storage",
  "logger",
  "conversationEvents",
] as const;

function toItemPayload(item: WorkingListItem, title: string): JsonObject {
  return {
    itemId: item.id,
    label: item.label,
    sublabel: item.sublabel ?? null,
    ref: item.ref ?? null,
    title,
  };
}

async function createRuntime(
  host: ExtensionHostEnvironment,
): Promise<ExtensionRuntimeContribution> {
  if (!host.storage || !host.logger || !host.conversationEvents) {
    throw new Error(
      "Working list requires host storage, logger, and conversationEvents",
    );
  }
  const storage = host.storage;
  const logger = host.logger;
  const conversationEvents = host.conversationEvents;
  const saved = await storage.read(DEFAULT_EXTENSION_ID, DEFAULT_STORAGE_KEY);
  let state: WorkingListState =
    saved === undefined
      ? emptyWorkingListState(Date.now())
      : workingListStateSchema.parse(saved);
  /** The list that was just cleared. It can be put back until the next change. */
  let cleared: WorkingListState | undefined;
  const { enqueue, close } = createOperationQueue();

  const slotState = createSlotState(listPanel(state), (error) => {
    logger.error("Working list slot listener failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  });

  function listPanel(next: WorkingListState): SlotState {
    const total = next.items.length;
    const done = next.items.filter((item) => item.done).length;
    return {
      badge: total - done || null,
      visible: true,
      panel: {
        type: "list",
        title: next.title,
        ...(!next.items.length
          ? {
              draft: {
                label: "Make list",
                prompt: "Make a shortlist of options for ",
              },
            }
          : {}),
        emptyMessage: "Ask Lumen to fill this list.",
        items: next.items.map((item) => ({
          id: item.id,
          label: item.label,
          sublabel: item.sublabel,
          actionLabel: "Discuss in chat",
          onClick: () => selectItem(item.id),
          checkable: true,
          checked: item.done === true,
          onToggle: async () => {
            await checkItem(item.id, !item.done);
          },
        })),
        ...(next.items.length > 0
          ? {
              status: {
                label: done
                  ? `${done} of ${total} done`
                  : total === 1
                    ? "1 item"
                    : `${total} items`,
              },
              actions: [
                {
                  id: "clear",
                  label: "Clear",
                  variant: "secondary",
                  onClick: async () => {
                    await clearList();
                  },
                },
              ],
            }
          : cleared
            ? {
                status: { label: `Cleared “${cleared.title}”` },
                actions: [
                  {
                    id: "restore",
                    label: "Undo",
                    onClick: async () => {
                      await enqueue(async () => {
                        if (cleared)
                          await commit({ ...cleared, updatedAt: Date.now() });
                      });
                    },
                  },
                ],
              }
            : {}),
      },
    };
  }

  async function commit(
    next: WorkingListState,
    replaced?: WorkingListState,
  ): Promise<ToolResult> {
    const parsed = workingListStateSchema.parse(next);
    const snapshot = structuredClone(parsed);
    await storage.write(DEFAULT_EXTENSION_ID, DEFAULT_STORAGE_KEY, snapshot);
    state = snapshot;
    cleared = replaced;
    slotState.replaceState(listPanel(state));
    return { success: true, data: structuredClone(state) };
  }

  /** Change one item, or drop it by returning undefined. */
  function changeItem(
    itemId: string,
    change: (item: WorkingListItem) => WorkingListItem | undefined,
  ): Promise<ToolResult> {
    return enqueue(async () => {
      if (!state.items.some((item) => item.id === itemId)) {
        return { success: false, error: `Item not found: ${itemId}` };
      }
      return commit({
        ...state,
        items: state.items.flatMap((item) =>
          item.id === itemId ? (change(item) ?? []) : item,
        ),
        updatedAt: Date.now(),
      });
    });
  }

  function checkItem(itemId: string, done: boolean): Promise<ToolResult> {
    return changeItem(itemId, (item) => ({ ...item, done }));
  }

  function clearList(): Promise<ToolResult> {
    return enqueue(() =>
      commit(
        emptyWorkingListState(Date.now()),
        state.items.length > 0 ? state : cleared,
      ),
    );
  }

  async function selectItem(itemId: string): Promise<void> {
    await enqueue(async () => {
      const item = state.items.find((candidate) => candidate.id === itemId);
      if (!item) return;
      try {
        await conversationEvents.publish({
          type: "list.item.selected",
          payload: toItemPayload(item, state.title),
          turnPolicy: "start-turn",
          deduplicationKey: globalThis.crypto.randomUUID(),
        });
      } catch (error) {
        logger.error("Failed to publish working list selection", {
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    });
  }

  function tool<T extends z.ZodType>(
    name: string,
    description: string,
    schema: T,
    parameters: ToolParameterSchema,
    run: (args: z.output<T>) => Promise<ToolResult>,
    options: Pick<ExtensionTool, "effect"> = {},
  ): ExtensionTool {
    return {
      ...options,
      definition: {
        type: "function",
        function: { name, description, parameters },
      },
      validate: (args) => {
        const result = schema.safeParse(args);
        return result.success
          ? { valid: true }
          : { valid: false, error: result.error.message, retryable: true };
      },
      handler: async (args) => {
        try {
          return await run(schema.parse(args));
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
            retryable: error instanceof z.ZodError,
          };
        }
      },
    };
  }

  return {
    tools: [
      tool(
        "working_list_set_items",
        "Replace the working list with up to 5 short items (for example emails to reply to after calling a connection). Then open the card with lumen_open_card using slotId working-list.main. Opening is a separate app tool. Store a stable item id and optional ref from the source system so a later selection can continue the work.",
        setItemsArgsSchema,
        setItemsParameters,
        ({ title, items }) =>
          enqueue(() =>
            commit({
              title,
              items,
              updatedAt: Date.now(),
            }),
          ),
      ),
      tool(
        "working_list_check_item",
        "Tick off a working-list item once it is done, or untick it. It stays on the list. Does not call the source connection.",
        checkItemArgsSchema,
        checkItemParameters,
        ({ itemId, done }) => checkItem(itemId, done),
      ),
      tool(
        "working_list_remove_item",
        "Take one item off the working list. Use working_list_check_item for something that is done. Does not call the source connection.",
        removeItemArgsSchema,
        removeItemParameters,
        ({ itemId }) => changeItem(itemId, () => undefined),
      ),
      tool(
        "working_list_clear",
        "Empty the working list. Does not call remote tools or connections.",
        emptyArgsSchema,
        emptyParameters,
        () => clearList(),
      ),
      tool(
        "working_list_get",
        "Read the current working list snapshot.",
        emptyArgsSchema,
        emptyParameters,
        () =>
          enqueue(async () => ({
            success: true,
            data: structuredClone(state),
          })),
        { effect: "read" },
      ),
    ],
    slots: [
      {
        id: `${DEFAULT_EXTENSION_ID}.main`,
        label: "Working list",
        icon: "list",
        priority: 90,
        state: slotState,
      },
    ],
    dispose: close,
  };
}

export function createExtension(): RagdollExtension {
  return defineExtension({
    id: DEFAULT_EXTENSION_ID,
    name: "Working List",
    version: "0.1.1",
    description:
      "A short list the agent fills from tools or connections, then shows as a card",
    requiredCapabilities: [...REQUIRED_HOST_CAPABILITIES],
    optionalCapabilities: [],
    createRuntime,
  });
}
