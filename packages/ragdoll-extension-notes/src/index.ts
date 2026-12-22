/**
 * Notes — longer writing the agent stores on a card instead of in chat.
 *
 * Tools:
 * - notes_write: Create or replace a note
 * - notes_list: Read titles and excerpts
 * - notes_get: Read one full note
 * - notes_open: Show a note in the conversation
 * - notes_delete: Remove a note
 */

import {
  createExtension as defineExtension,
  createOperationQueue,
  matchReferences,
  z,
  type ExtensionHostEnvironment,
  type ExtensionReferenceProvider,
  type ExtensionRuntimeContribution,
  type ExtensionTool,
  type ExtensionView,
  type RagdollExtension,
  type ToolParameterSchema,
  type ToolResult,
} from "@vokality/ragdoll-extensions";
import {
  createDerivedSlotState,
  createSlotState,
  type SlotState,
} from "@vokality/ragdoll-extensions/slots";
import {
  emptyArgsSchema,
  emptyParameters,
  excerpt,
  loadNotesState,
  MAX_NOTES,
  noteIdArgsSchema,
  noteIdParameters,
  notesStateSchema,
  sortedNotes,
  summarizeNote,
  summarizeNotes,
  writeNoteArgsSchema,
  writeNoteParameters,
  type Note,
  type NotesState,
} from "./notes-state.js";

export {
  emptyNotesState,
  excerpt,
  loadNotesState,
  MAX_NOTE_BODY,
  MAX_NOTE_ID,
  MAX_NOTE_TITLE,
  MAX_NOTES,
  noteIdArgsSchema,
  notesStateSchema,
  noteSchema,
  sortedNotes,
  summarizeNote,
  summarizeNotes,
  writeNoteArgsSchema,
} from "./notes-state.js";
export type { Note, NotesState } from "./notes-state.js";

const DEFAULT_EXTENSION_ID = "notes";
const DEFAULT_STORAGE_KEY = "state";
const REQUIRED_HOST_CAPABILITIES = ["storage", "logger"] as const;

async function createRuntime(
  host: ExtensionHostEnvironment,
): Promise<ExtensionRuntimeContribution> {
  if (!host.storage || !host.logger) {
    throw new Error("Notes requires host storage and logger");
  }
  const storage = host.storage;
  const logger = host.logger;
  const saved = await storage.read(DEFAULT_EXTENSION_ID, DEFAULT_STORAGE_KEY);
  let state: NotesState = loadNotesState(saved);
  let selectedNoteId: string | null = null;
  let deleted: Note | undefined;
  const { enqueue, close } = createOperationQueue();

  const slotState = createSlotState(project(), (error) => {
    logger.error("Notes slot listener failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  });

  function snapshot(): {
    selectedNoteId: string | null;
    notes: ReturnType<typeof summarizeNote>[];
  } {
    return summarizeNotes(state.notes, selectedNoteId);
  }

  function project(): SlotState {
    const selected = selectedNoteId
      ? state.notes.find((note) => note.id === selectedNoteId)
      : undefined;
    const countLabel =
      state.notes.length === 1 ? "1 note" : `${state.notes.length} notes`;
    if (selected) {
      return {
        badge: state.notes.length || null,
        visible: true,
        panel: {
          type: "document",
          title: selected.title,
          draft: {
            label: "Edit note",
            prompt: `Update my note “${selected.title.replace(/[\r\n]+/g, " ")}” with this change: `,
          },
          body: selected.body,
          status: { label: countLabel },
          actions: [
            {
              id: "back",
              label: "All notes",
              variant: "secondary",
              onClick: async () => {
                await selectNote(null);
              },
            },
            {
              id: `delete:${selected.id}`,
              label: "Delete",
              variant: "danger",
              onClick: async () => {
                await removeNote(selected.id);
              },
            },
          ],
        },
      };
    }
    const undo = deleted;
    return {
      badge: state.notes.length || null,
      visible: true,
      panel: {
        type: "list",
        title: "Notes",
        draft: { label: "New note", prompt: "Save this note: " },
        emptyMessage:
          "Ask Lumen to save a longer note here instead of filling the chat.",
        items: sortedNotes(state.notes).map((note) => ({
          id: note.id,
          label: note.title,
          sublabel: excerpt(note.body),
          onClick: () => selectNote(note.id),
        })),
        ...(undo
          ? {
              status: { label: `Deleted “${undo.title}”` },
              actions: [
                {
                  id: `restore:${undo.id}`,
                  label: "Undo delete",
                  variant: "primary",
                  onClick: () =>
                    enqueue(async () => {
                      if (
                        deleted !== undo ||
                        state.notes.some((note) => note.id === undo.id)
                      )
                        throw new Error(
                          "The note has changed. Open All notes to check it.",
                        );
                      if (state.notes.length >= MAX_NOTES)
                        throw new Error(
                          "Notes is full. Free a space before restoring.",
                        );
                      await persist([...state.notes, undo]);
                      selectedNoteId = undo.id;
                      deleted = undefined;
                      slotState.replaceState(project());
                    }),
                },
              ],
            }
          : state.notes.length > 0
            ? { status: { label: countLabel } }
            : {}),
      },
    };
  }

  async function persist(notes: Note[]): Promise<void> {
    const parsed = notesStateSchema.parse({ notes });
    const snapshotState = structuredClone(parsed);
    await storage.write(
      DEFAULT_EXTENSION_ID,
      DEFAULT_STORAGE_KEY,
      snapshotState,
    );
    state = snapshotState;
  }

  function selectNote(noteId: string | null): Promise<ToolResult> {
    return enqueue(async () => {
      if (noteId !== null && !state.notes.some((note) => note.id === noteId)) {
        return { success: false, error: `Note not found: ${noteId}` };
      }
      selectedNoteId = noteId;
      slotState.replaceState(project());
      return { success: true, data: snapshot() };
    });
  }

  function removeNote(noteId: string): Promise<ToolResult> {
    return enqueue(async () => {
      const removed = state.notes.find((note) => note.id === noteId);
      if (!removed) {
        return { success: false, error: `Note not found: ${noteId}` };
      }
      await persist(state.notes.filter((note) => note.id !== noteId));
      deleted = removed;
      if (selectedNoteId === noteId) selectedNoteId = null;
      slotState.replaceState(project());
      return { success: true, data: snapshot() };
    });
  }

  function tool<T extends z.ZodType>(
    name: string,
    description: string,
    schema: T,
    parameters: ToolParameterSchema,
    run: (args: z.output<T>) => Promise<ToolResult>,
    options: Pick<ExtensionTool, "effect" | "confirmation"> = {},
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

  const noteView: ExtensionView = {
    id: "note",
    label: "Note",
    icon: "notebook",
    open: (params) => {
      const parsed = noteIdArgsSchema.safeParse(params);
      if (!parsed.success) return null;
      const { noteId } = parsed.data;
      const find = () => state.notes.find((note) => note.id === noteId);
      const opened = find();
      if (!opened) return null;
      return createDerivedSlotState({
        getSourceState: find,
        subscribeToSource: (callback) => slotState.subscribe(callback),
        deriveState: (note): SlotState => ({
          badge: null,
          visible: note !== undefined,
          panel: {
            type: "document",
            title: note?.title ?? opened.title,
            body: note?.body ?? "This note was deleted.",
          },
        }),
      });
    },
  };

  const noteReferences: ExtensionReferenceProvider = {
    id: "notes",
    label: "Notes",
    icon: "notebook",
    search: (query) =>
      matchReferences(
        sortedNotes(state.notes).map((note) => ({
          id: note.id,
          title: note.title,
          detail: excerpt(note.body),
        })),
        query,
      ),
    read: (noteId) => {
      const note = state.notes.find((candidate) => candidate.id === noteId);
      return note
        ? { title: note.title, text: `Note ID: ${note.id}\n\n${note.body}` }
        : null;
    },
  };

  return {
    views: [noteView],
    references: [noteReferences],
    tools: [
      tool(
        "notes_write",
        "Save a longer plain-text note on the notes card instead of putting it in the chat bubble. Use this for plans, summaries, drafts, research, and any writing that would overflow a short message. Then show it in the conversation with notes_open, or open the card with lumen_open_card using slotId notes.main. Pass id to update an existing note. The chat reply should name the note and stay brief; do not paste the body.",
        writeNoteArgsSchema,
        writeNoteParameters,
        ({ id, title, body }) =>
          enqueue(async () => {
            const now = Date.now();
            const existing = id
              ? state.notes.find((note) => note.id === id)
              : undefined;
            if (!existing && state.notes.length >= MAX_NOTES) {
              return {
                success: false,
                error: `Notes is full (${MAX_NOTES}). Delete a note before adding another.`,
              };
            }
            const note: Note = existing
              ? {
                  ...existing,
                  title,
                  body,
                  updatedAt: now,
                }
              : {
                  id: id ?? globalThis.crypto.randomUUID(),
                  title,
                  body,
                  createdAt: now,
                  updatedAt: now,
                };
            const notes = existing
              ? state.notes.map((candidate) =>
                  candidate.id === note.id ? note : candidate,
                )
              : [...state.notes, note];
            await persist(notes);
            if (deleted?.id === note.id) deleted = undefined;
            selectedNoteId = note.id;
            slotState.replaceState(project());
            return { success: true, data: summarizeNote(note) };
          }),
      ),
      tool(
        "notes_list",
        "Read note ids, titles, and short excerpts. Use notes_get for a full body before editing.",
        emptyArgsSchema,
        emptyParameters,
        () =>
          enqueue(async () => ({
            success: true,
            data: snapshot(),
          })),
      ),
      tool(
        "notes_get",
        "Read one full note by id, including its body.",
        noteIdArgsSchema,
        noteIdParameters,
        ({ noteId }) =>
          enqueue(async () => {
            const note = state.notes.find(
              (candidate) => candidate.id === noteId,
            );
            if (!note) {
              return { success: false, error: `Note not found: ${noteId}` };
            }
            return { success: true, data: structuredClone(note) };
          }),
      ),
      tool(
        "notes_open",
        "Show one note's full body to the user in the conversation. The panel stays up to date, so do not call this again after editing a note that is already shown.",
        noteIdArgsSchema,
        noteIdParameters,
        async ({ noteId }) => {
          const result = await selectNote(noteId);
          return result.success
            ? { ...result, view: { id: noteView.id, params: { noteId } } }
            : result;
        },
      ),
      tool(
        "notes_delete",
        "Delete a note. Does not change chat history.",
        noteIdArgsSchema,
        noteIdParameters,
        ({ noteId }) => removeNote(noteId),
        {
          effect: "destructive",
          confirmation: ({ noteId }) => {
            const note = state.notes.find(
              (candidate) => candidate.id === noteId,
            );
            return note
              ? `Delete the note “${note.title}”?`
              : "Delete this note?";
          },
        },
      ),
    ],
    slots: [
      {
        id: `${DEFAULT_EXTENSION_ID}.main`,
        label: "Notes",
        icon: "notebook",
        priority: 85,
        state: slotState,
      },
    ],
    dispose: close,
  };
}

export function createExtension(): RagdollExtension {
  return defineExtension({
    id: DEFAULT_EXTENSION_ID,
    name: "Notes",
    version: "0.1.0",
    description: "Save longer writing on a card so chat stays short",
    requiredCapabilities: [...REQUIRED_HOST_CAPABILITIES],
    optionalCapabilities: [],
    createRuntime,
  });
}
