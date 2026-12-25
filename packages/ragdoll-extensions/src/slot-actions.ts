import { z } from "zod";
import { formValuesSchema, parseFormValues } from "./form.js";
import type { ConfigValues } from "./types/config-schema.js";
import type {
  ListPanelItem,
  ListPanelSection,
  PanelAction,
  SerializedListPanelItem,
  SerializedPanelAction,
  SerializedSlotState,
  SlotState,
} from "./slots.js";

export const SLOT_ANSWER_MAX_LENGTH = 2000;

export type SlotActionRequest =
  | {
      actionType: "entry-submit";
      actionId: string;
      payload: string;
    }
  | {
      actionType: "form-submit";
      actionId: string;
      payload: ConfigValues;
    }
  | {
      actionType: "panel-action";
      actionId: string;
    }
  | {
      actionType: "cell-click";
      actionId: string;
    }
  | {
      actionType: "section-action";
      sectionId: string;
      actionId: string;
    }
  | {
      actionType: "item-click" | "item-toggle";
      sectionId?: string;
      actionId: string;
    }
  | {
      actionType: "answer-submit";
      actionId: string;
      payload: string;
    };

const id = z.string().min(1);
export const slotActionRequestSchema: z.ZodType<SlotActionRequest> =
  z.discriminatedUnion("actionType", [
    z.strictObject({
      actionType: z.literal("entry-submit"),
      actionId: id,
      payload: z.string().trim().min(1).max(100),
    }),
    z.strictObject({
      actionType: z.literal("form-submit"),
      actionId: id,
      payload: formValuesSchema,
    }),
    z.strictObject({ actionType: z.literal("panel-action"), actionId: id }),
    z.strictObject({ actionType: z.literal("cell-click"), actionId: id }),
    z.strictObject({
      actionType: z.literal("section-action"),
      sectionId: id,
      actionId: id,
    }),
    z.strictObject({
      actionType: z.enum(["item-click", "item-toggle"]),
      sectionId: id.optional(),
      actionId: id,
    }),
    z.strictObject({
      actionType: z.literal("answer-submit"),
      actionId: id,
      payload: z.string().min(1).max(SLOT_ANSWER_MAX_LENGTH),
    }),
  ]);

type SendAction = (request: SlotActionRequest) => Promise<void>;

/** Restore controls for a remote panel. The host binds send to one slot registration. */
export function hydrateSlotState(
  state: SerializedSlotState,
  send: SendAction,
): SlotState {
  const { panel, ...slot } = state;
  const bindAction = (
    action: SerializedPanelAction,
    sectionId?: string,
  ): PanelAction => ({
    ...action,
    onClick: () =>
      send(
        sectionId === undefined
          ? { actionType: "panel-action", actionId: action.id }
          : { actionType: "section-action", sectionId, actionId: action.id },
      ),
  });
  const actions = panel.actions?.map((action) => bindAction(action));
  switch (panel.type) {
    case "scene":
    case "canvas":
    case "document":
      return { ...slot, panel: { ...panel, actions } };
    case "form": {
      const { canSubmit, ...form } = panel;
      return {
        ...slot,
        panel: {
          ...form,
          actions,
          onSubmit: canSubmit
            ? (payload: ConfigValues) =>
                send({
                  actionType: "form-submit",
                  actionId: form.formId,
                  payload,
                })
            : undefined,
        },
      };
    }
    case "list": {
      const { canSubmit, ...list } = panel;
      const entry = panel.entry;
      const bindItem = (
        { canClick, canToggle, ...item }: SerializedListPanelItem,
        sectionId?: string,
      ): ListPanelItem => {
        const target =
          sectionId === undefined
            ? { actionId: item.id }
            : { actionId: item.id, sectionId };
        return {
          ...item,
          onClick: canClick
            ? () => send({ actionType: "item-click", ...target })
            : undefined,
          onToggle: canToggle
            ? () => send({ actionType: "item-toggle", ...target })
            : undefined,
        };
      };
      return {
        ...slot,
        panel: {
          ...list,
          ...(canSubmit && entry
            ? {
                onSubmit: async (payload: string) => {
                  await send({
                    actionType: "entry-submit",
                    actionId: entry.id,
                    payload,
                  });
                },
              }
            : {}),
          actions,
          items: panel.items?.map((item) => bindItem(item)),
          sections: panel.sections?.map((section): ListPanelSection => ({
            ...section,
            items: section.items.map((item) => bindItem(item, section.id)),
            actions: section.actions?.map((action) =>
              bindAction(action, section.id),
            ),
          })),
        },
      };
    }
    case "grid":
      return {
        ...slot,
        panel: {
          ...panel,
          actions,
          cells: panel.cells.map(({ canClick, ...cell }) => ({
            ...cell,
            onClick:
              canClick && !cell.disabled
                ? () => send({ actionType: "cell-click", actionId: cell.id })
                : undefined,
          })),
        },
      };
    case "cards": {
      const { card, answerInput, result, canSubmit, ...frame } = panel;
      if (card.face === "front") {
        if (!answerInput || answerInput.id !== card.attemptId)
          throw new Error("Invalid card answer target");
        return {
          ...slot,
          panel: {
            ...frame,
            card,
            actions,
            answerInput,
            onSubmitAnswer:
              canSubmit && !answerInput.disabled
                ? (payload) =>
                    send({
                      actionType: "answer-submit",
                      actionId: card.attemptId,
                      payload,
                    })
                : undefined,
          },
        };
      }
      if (!result) throw new Error("Revealed cards panel is missing result");
      return {
        ...slot,
        panel: { ...frame, card, result, actions: actions ?? [] },
      };
    }
  }
}

/** Resolve within one scope. Ambiguous IDs cannot safely identify a callback. */
function unique<T extends { id: string }>(
  entries: readonly T[] | undefined,
  target: string,
): T | undefined {
  let found: T | undefined;
  for (const entry of entries ?? []) {
    if (entry.id !== target) continue;
    if (found) return undefined;
    found = entry;
  }
  return found;
}

/** Run a validated request against the latest owner state, never the rendered snapshot. */
export async function dispatchSlotAction(
  state: SlotState,
  request: SlotActionRequest,
): Promise<void> {
  const { actionType, actionId } = request;
  const { panel } = state;
  if (!state.visible) throw new Error("This card is no longer available.");
  switch (actionType) {
    case "entry-submit": {
      if (
        panel.type !== "list" ||
        !panel.entry ||
        panel.entry.id !== actionId ||
        !panel.onSubmit ||
        request.payload.length > panel.entry.maxLength
      )
        break;
      await panel.onSubmit(request.payload);
      return;
    }
    case "form-submit": {
      if (panel.type !== "form" || panel.formId !== actionId || !panel.onSubmit)
        break;
      const submission = parseFormValues(panel.fields, request.payload);
      if (!submission.success)
        throw new Error(Object.values(submission.errors).join(". "));
      await panel.onSubmit(submission.values);
      return;
    }
    case "answer-submit": {
      if (panel.type !== "cards" || panel.card.face !== "front") break;
      const input = panel.answerInput;
      if (
        !input ||
        input.id !== actionId ||
        panel.card.attemptId !== actionId ||
        input.disabled ||
        !panel.onSubmitAnswer
      )
        break;
      const limit = Math.min(
        input.maxLength ?? SLOT_ANSWER_MAX_LENGTH,
        SLOT_ANSWER_MAX_LENGTH,
      );
      if (request.payload.length > limit)
        throw new Error(`Answer exceeds max length (${limit})`);
      await panel.onSubmitAnswer(request.payload);
      return;
    }
    case "panel-action":
    case "section-action": {
      const actions =
        request.actionType === "panel-action"
          ? panel.actions
          : panel.type === "list"
            ? unique(panel.sections, request.sectionId)?.actions
            : undefined;
      const action = unique(actions, actionId);
      if (!action?.onClick || action.disabled) break;
      await action.onClick();
      return;
    }
    case "cell-click": {
      if (panel.type !== "grid") break;
      const cell = unique(panel.cells, actionId);
      if (!cell?.onClick || cell.disabled) break;
      await cell.onClick();
      return;
    }
    case "item-click":
    case "item-toggle": {
      if (panel.type !== "list") break;
      const items =
        request.sectionId === undefined
          ? panel.items
          : unique(panel.sections, request.sectionId)?.items;
      const item = unique(items, actionId);
      const callback =
        actionType === "item-click" ? item?.onClick : item?.onToggle;
      if (!callback) break;
      await callback();
      return;
    }
  }
  throw new Error(`Action not found: ${actionType}:${actionId}`);
}
