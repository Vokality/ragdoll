import { skySchema } from "./daily-activity.js";
import type { PresetIconName } from "./preset-icon.js";
import { z } from "zod";
import type { CanvasDocument } from "./canvas.js";
import type { ConfigSchema, ConfigValues } from "./types/config-schema.js";
import { formFieldsSchema } from "./form.js";
export {
  FORM_TEXT_MAX_LENGTH,
  formFieldsSchema,
  formValuesSchema,
  initialFormValues,
  parseFormValues,
  type FormSubmission,
} from "./form.js";
export type {
  ConfigField,
  ConfigSchema,
  ConfigValues,
} from "./types/config-schema.js";
export type { PresetIconName } from "./preset-icon.js";
export {
  SLOT_ANSWER_MAX_LENGTH,
  dispatchSlotAction,
  hydrateSlotState,
  slotActionRequestSchema,
  type SlotActionRequest,
} from "./slot-actions.js";
export {
  recoverCanvasDocument,
  canvasDocumentSchema,
  canvasElementSchema,
  serializeCanvasSvg,
} from "./canvas.js";
export type { CanvasDocument, CanvasElement } from "./canvas.js";
/**
 * React-free contracts and state utilities for extension-contributed slots.
 *
 * This module provides state management utilities that can be used in any
 * environment (Bun, Electron main process, browser) without requiring React.
 *
 * For React components and hooks, use "@vokality/ragdoll-extensions/ui".
 *
 * @example
 * ```ts
 * // In Electron main process or extension code
 * import { createSlotState } from "@vokality/ragdoll-extensions/slots";
 *
 * const slotState = createSlotState(
 *   {
 *     badge: 0,
 *     visible: true,
 *     panel: { type: "list", title: "Tasks", sections: [] },
 *   },
 *   reportError,
 * );
 * ```
 */

// =============================================================================
// Types (React-free subset)
// =============================================================================

/**
 * Status indicator for list items
 */
export type ItemStatus = "default" | "active" | "success" | "warning" | "error";

/**
 * A single item in a list panel
 */
export interface ListPanelItem {
  /** Unique identifier */
  id: string;
  /** Primary text */
  label: string;
  /** Secondary text (optional) */
  sublabel?: string;
  /** Visual status indicator */
  status?: ItemStatus;
  /** Emphasize one value, such as the remaining time in a countdown. */
  emphasis?: "metric";
  progress?: PanelProgress;
  /** Name the effect of selecting a row. */
  actionLabel?: string;
  /** Whether item shows a checkbox */
  checkable?: boolean;
  /** Checkbox state (only if checkable) */
  checked?: boolean;
  /** Called when checkbox is toggled */
  onToggle?: () => void;
  /** Called when item is clicked (not the checkbox) */
  onClick?: () => void;
  /** Media/thumbnail image URL (e.g., album artwork) */
  mediaUrl?: string;
  /** Alt text for media image */
  mediaAlt?: string;
  /** Additional metadata for rendering */
  meta?: Record<string, unknown>;
}

/**
 * Action button in a panel
 */
export interface PanelAction {
  /** Unique identifier */
  id: string;
  /** Button label */
  label: string;
  /** Button variant */
  variant?: "primary" | "secondary" | "danger";
  /** Whether button is disabled */
  disabled?: boolean;
  /** Click handler */
  onClick: () => void | Promise<void>;
}

/**
 * Section grouping for list items
 */
export interface ListPanelSection {
  /** Section identifier */
  id: string;
  /** Section title */
  title: string;
  /** Items in this section */
  items: ListPanelItem[];
  /** Section-level actions */
  actions?: PanelAction[];
  /** Whether section is collapsible */
  collapsible?: boolean;
  /** Whether section starts collapsed */
  defaultCollapsed?: boolean;
}

/** A hint for the latest edit, scoped to a single slot. Content remains authoritative. */
const panelChangeSchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  ids: z.array(z.string().min(1).max(256)).min(1).max(100),
});
export type PanelChange = z.infer<typeof panelChangeSchema>;

/** Drop invalid optional hints without losing the actual content. */
function serializeChange(change: PanelChange | undefined) {
  if (change === undefined) return {};
  const parsed = panelChangeSchema.safeParse(change);
  return { change: parsed.success ? parsed.data : undefined };
}

/** Plain text offered for editing. Selecting it never invokes a tool. */
export const draftSchema = z.strictObject({
  label: z
    .string()
    .min(1)
    .max(24)
    .regex(/^[^\r\n]+$/),
  prompt: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[^\r\n]+$/),
});
export type DraftSuggestion = z.infer<typeof draftSchema>;

/** Shared card regions. The host owns dimensions and the leading avatar area. */
export interface PanelFrame {
  draft?: DraftSuggestion;
  /** Stable identity in the fixed header. */
  title: string;
  /** Optional concise state shown below the title, never as a body item. */
  status?: PanelStatus;
  /** Optional progress in the header. */
  progress?: PanelProgress;
  /** Ordered controls in the fixed footer; section actions stay with their section. */
  actions?: PanelAction[];
}

export interface PanelStatus {
  label: string;
  tone?: ItemStatus;
}

/**
 * Configuration for a list-based panel (React-free version)
 */
const sceneSchema = z.strictObject({
  sky: skySchema,
  night: z.boolean(),
  caption: z
    .strictObject({
      label: z.string().min(1).max(80),
      detail: z.string().min(1).max(100),
    })
    .optional(),
});
export type PanelScene = z.infer<typeof sceneSchema>;
/** Bounded scene vocabulary. The extension decides what each stage means. */
const subjectSchema = z.strictObject({
  actionId: z.string().min(1).max(128).optional(),
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(36),
  detail: z.string().min(1).max(96),
  art: z.enum(["soil", "seedling", "sprout", "bud", "flower"]),
  hue: z.enum(["rose", "cream", "violet", "gold", "peach"]),
});
export type SceneSubject = z.infer<typeof subjectSchema>;
const interactiveSceneSchema = sceneSchema
  .pick({ sky: true, night: true })
  .extend({
    tool: z.literal("water").optional(),
    counter: z.strictObject({
      value: z.int().nonnegative(),
      label: z.string().min(1).max(24),
    }),
    guide: z.strictObject({
      title: z.string().min(1).max(32),
      body: z.string().min(1).max(240),
    }),
    subjects: z.array(subjectSchema).min(1).max(5),
    focusId: z.string().min(1).max(64),
  })
  .refine((scene) => {
    const ids = new Set(scene.subjects.map((item) => item.id));
    return ids.size === scene.subjects.length && ids.has(scene.focusId);
  }, "Scene subjects require distinct IDs and a valid focal subject");
export interface ScenePanelConfig extends PanelFrame {
  type: "scene";
  scene: z.infer<typeof interactiveSceneSchema>;
  change?: PanelChange;
}
const entrySchema = z.strictObject({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(24),
  placeholder: z.string().min(1).max(80),
  maxLength: z.int().min(1).max(100),
});
export interface ListPanelConfig extends PanelFrame {
  scene?: PanelScene;
  entry?: z.infer<typeof entrySchema>;
  onSubmit?: (text: string) => Promise<void>;
  type: "list";
  /** Message to show when list is empty */
  emptyMessage?: string;
  /** Flat list of items (use this OR sections, not both) */
  items?: ListPanelItem[];
  /** Grouped sections (use this OR items, not both) */
  sections?: ListPanelSection[];
}

/**
 * A single clickable cell in a grid panel
 */
export interface GridPanelCell {
  /** Unique identifier */
  id: string;
  /** Primary text */
  label: string;
  /** Secondary text (optional) */
  sublabel?: string;
  /** Visual status indicator */
  status?: ItemStatus;
  /** Whether the cell control is disabled */
  disabled?: boolean;
  /** Additional metadata for rendering */
  meta?: Record<string, unknown>;
  /** Accessible name for the interactive cell */
  ariaLabel?: string;
  /** Called when the cell is clicked */
  onClick?: () => void | Promise<void>;
}

/** Terminal state displayed in place of a completed grid */
export interface GridPanelResult {
  /** Primary result text */
  title: string;
  /** Supporting result text */
  message?: string;
  /** Semantic result styling */
  status: "success" | "error" | "default";
}

/**
 * Configuration for a grid-based panel (React-free version)
 */
export interface GridPanelConfig extends PanelFrame {
  type: "grid";
  change?: PanelChange;
  /** Message to show when the grid is empty */
  emptyMessage?: string;
  /** Column count for CSS grid layout */
  columns: number;
  /** Grid cells in row-major order */
  cells: GridPanelCell[];
  /** Terminal state shown in place of the grid */
  result?: GridPanelResult;
  /** Keep final positions visible when the result is conveyed by the header. */
  retainGridOnResult?: boolean;
}

/** Progress displayed in the shared panel header. */
export interface PanelProgress {
  /** Current completed units or position, between zero and total. */
  current: number;
  /** Total units (must be > 0). */
  total: number;
  /** Optional progress label */
  label?: string;
}

/** Result banner shown after an answer is graded */
export interface CardsPanelResult {
  /** Primary result text */
  title: string;
  /** Supporting result text */
  message?: string;
  /** Semantic result styling */
  status: "success" | "error" | "default";
}

/** Shared card content for front and revealed phases */
export interface CardsPanelCardBase {
  /** Stable card identity in the deck */
  id: string;
  /** Opaque identity for this presentation attempt */
  attemptId: string;
  /** Prompt / front text */
  front: string;
  /** Answer / back text (always required for study cards) */
  back: string;
}

/** Typed answer field shown while the card face is front */
export interface CardsAnswerInput {
  /** Must equal `card.attemptId` so stale submits can be rejected */
  id: string;
  /** Input placeholder */
  placeholder?: string;
  /** Submit button label */
  submitLabel?: string;
  /** Whether the input/submit controls are disabled */
  disabled?: boolean;
  /** Max answer length; must be <= IPC max (2000) */
  maxLength?: number;
}

/** Cards panel before the learner submits an answer */
export interface CardsPanelFront extends PanelFrame {
  type: "cards";
  progress: PanelProgress;
  card: CardsPanelCardBase & { face: "front" };
  answerInput: CardsAnswerInput;
  result?: never;
  actions?: PanelAction[];
  onSubmitAnswer?: (answer: string) => void | Promise<void>;
}

/** Cards panel after grading, with the back face revealed */
export interface CardsPanelRevealed extends PanelFrame {
  type: "cards";
  progress: PanelProgress;
  card: CardsPanelCardBase & { face: "back" };
  answerInput?: never;
  result: CardsPanelResult;
  actions: PanelAction[];
  onSubmitAnswer?: never;
}

/**
 * Configuration for a flash-card study panel (React-free version).
 *
 * Front and revealed phases are distinct so impossible combinations
 * (submit while revealed, missing back, etc.) cannot be expressed cleanly.
 */
export type CardsPanelConfig = CardsPanelFront | CardsPanelRevealed;

/**
 * Union of panel configuration types (React-free version)
 */
export interface CanvasPanelConfig extends PanelFrame {
  type: "canvas";
  change?: PanelChange;
  document: CanvasDocument;
}

/**
 * Configuration for a long-form text panel (React-free version).
 *
 * Body is plain text. The renderer preserves line breaks and scrolls the
 * content region; keep titles and actions on PanelFrame.
 */
export interface DocumentPanelConfig extends PanelFrame {
  type: "document";
  /** Full note text shown in the scrolling content region. */
  body: string;
  /** Message to show when body is empty */
  emptyMessage?: string;
}

/** A short form. Fields use the same definitions as extension settings. */
export interface FormPanelConfig extends PanelFrame {
  type: "form";
  /** Identifies this form. A new ID clears what the user has typed. */
  formId: string;
  /** What the answers are for. */
  message?: string;
  fields: ConfigSchema;
  submitLabel?: string;
  /** Receives values that already match the fields. Reject to show an error. */
  onSubmit?: (values: ConfigValues) => Promise<void>;
}

export type PanelConfig =
  | FormPanelConfig
  | ScenePanelConfig
  | ListPanelConfig
  | GridPanelConfig
  | CardsPanelConfig
  | CanvasPanelConfig
  | DocumentPanelConfig;

/**
 * Dynamic state exposed by a slot
 */
export interface SlotState {
  /** Badge content (number, string, or null to hide) */
  badge: number | string | null;
  /** Whether the slot should be visible */
  visible: boolean;
  /** Current panel configuration */
  panel: PanelConfig;
}

/**
 * Subscription callback for slot state changes
 */
export type SlotStateCallback = () => void;

/**
 * Observable state interface for slots (useSyncExternalStore compatible)
 */
export interface SlotStateStore {
  /** Get current state snapshot */
  getState(): SlotState;
  /** Subscribe to state changes, returns unsubscribe function */
  subscribe(callback: SlotStateCallback): () => void;
}

/**
 * A React-free slot contribution accepted by the extension registry.
 */
export interface ExtensionSlot {
  suggestion?: DraftSuggestion;
  /** Globally unique slot identifier (prefer `<extension-id>.<slot-name>`). */
  id: string;
  /** Accessible label displayed by the host. */
  label: string;
  /** Host-provided icon identifier. */
  icon: PresetIconName;
  /** Ordering priority (higher values are shown first). */
  priority: number;
  /** Observable slot state. */
  state: SlotStateStore;
}

/** Action metadata safe to send across a process boundary. */
export type SerializedPanelAction = Omit<PanelAction, "onClick">;

/** Item metadata safe to send across a process boundary. */
export type SerializedListPanelItem = Omit<
  ListPanelItem,
  "onClick" | "onToggle"
> & {
  canClick: boolean;
  canToggle: boolean;
};

/** Section metadata safe to send across a process boundary. */
export type SerializedListPanelSection = Omit<
  ListPanelSection,
  "items" | "actions"
> & {
  items: SerializedListPanelItem[];
  actions?: SerializedPanelAction[];
};

/** List panel data with executable callbacks removed. */
export type SerializedListPanelConfig = Omit<
  ListPanelConfig,
  "items" | "sections" | "actions" | "onSubmit"
> & {
  canSubmit?: boolean;
  items?: SerializedListPanelItem[];
  sections?: SerializedListPanelSection[];
  actions?: SerializedPanelAction[];
};

/** Cell metadata safe to send across a process boundary. */
export type SerializedGridPanelCell = Omit<GridPanelCell, "onClick"> & {
  canClick: boolean;
};

/** Grid panel data with executable callbacks removed. */
export type SerializedGridPanelConfig = Omit<
  GridPanelConfig,
  "cells" | "actions"
> & {
  cells: SerializedGridPanelCell[];
  actions?: SerializedPanelAction[];
};

/** Cards panel data with executable callbacks removed. */
export type SerializedCardsPanelConfig = Omit<
  CardsPanelConfig,
  "actions" | "onSubmitAnswer"
> & {
  actions?: SerializedPanelAction[];
  canSubmit: boolean;
};

/** Panel data safe to send across a process boundary. */
export type SerializedCanvasPanelConfig = Omit<CanvasPanelConfig, "actions"> & {
  actions?: SerializedPanelAction[];
};

/** Document panel data with executable callbacks removed. */
export type SerializedDocumentPanelConfig = Omit<
  DocumentPanelConfig,
  "actions"
> & {
  actions?: SerializedPanelAction[];
};

/** Form data with executable callbacks removed. */
export type SerializedFormPanelConfig = Omit<
  FormPanelConfig,
  "actions" | "onSubmit"
> & {
  canSubmit: boolean;
  actions?: SerializedPanelAction[];
};

export type SerializedScenePanelConfig = Omit<ScenePanelConfig, "actions"> & {
  actions?: SerializedPanelAction[];
};
export type SerializedPanelConfig =
  | SerializedFormPanelConfig
  | SerializedScenePanelConfig
  | SerializedCanvasPanelConfig
  | SerializedDocumentPanelConfig
  | SerializedListPanelConfig
  | SerializedGridPanelConfig
  | SerializedCardsPanelConfig;

/** Slot state safe to send across IPC or another structured-clone boundary. */
export interface SerializedSlotState {
  badge: number | string | null;
  visible: boolean;
  panel: SerializedPanelConfig;
}

function serializeAction({
  onClick: _onClick,
  ...action
}: PanelAction): SerializedPanelAction {
  return action;
}

function serializeItem({
  onClick,
  onToggle,
  ...item
}: ListPanelItem): SerializedListPanelItem {
  return {
    ...item,
    canClick: typeof onClick === "function",
    canToggle: typeof onToggle === "function",
  };
}

function serializeCell({
  onClick,
  ...cell
}: GridPanelCell): SerializedGridPanelCell {
  return {
    ...cell,
    canClick: cell.disabled !== true && typeof onClick === "function",
  };
}

function canSubmitCardsAnswer(panel: CardsPanelConfig): boolean {
  if (panel.card.face !== "front" || !panel.answerInput) {
    return false;
  }
  return (
    panel.answerInput.disabled !== true &&
    panel.answerInput.id === panel.card.attemptId &&
    typeof panel.onSubmitAnswer === "function"
  );
}

function serializeCardsPanel(
  panel: CardsPanelConfig,
): SerializedCardsPanelConfig {
  const { onSubmitAnswer: _onSubmitAnswer, actions, ...rest } = panel;
  return {
    ...rest,
    actions: actions?.map(serializeAction),
    canSubmit: canSubmitCardsAnswer(panel),
  };
}

/** Remove executable callbacks while preserving which actions the host supports. */
export function serializeSlotState(state: SlotState): SerializedSlotState {
  const panel = state.panel;
  if (panel.draft !== undefined) draftSchema.parse(panel.draft);
  if (panel.type === "scene") {
    const scene = interactiveSceneSchema.parse(panel.scene);
    const actions = panel.actions?.map(serializeAction) ?? [];
    const ids = new Set(actions.map((action) => action.id));
    if (
      ids.size !== actions.length ||
      scene.subjects.some(
        (subject) => subject.actionId && !ids.has(subject.actionId),
      )
    ) {
      throw new Error("Scene actions must resolve to unique panel controls");
    }
    return {
      badge: state.badge,
      visible: state.visible,
      panel: {
        ...panel,
        scene,
        ...serializeChange(panel.change),
        actions,
      },
    };
  }
  if (panel.type === "form") {
    const { onSubmit, ...form } = panel;
    return {
      badge: state.badge,
      visible: state.visible,
      panel: {
        ...form,
        fields: formFieldsSchema.parse(panel.fields),
        canSubmit: typeof onSubmit === "function",
        actions: panel.actions?.map(serializeAction),
      },
    };
  }
  if (panel.type === "canvas") {
    return {
      badge: state.badge,
      visible: state.visible,
      panel: {
        ...panel,
        ...serializeChange(panel.change),
        document: structuredClone(panel.document),
        actions: panel.actions?.map(serializeAction),
      },
    };
  }
  if (panel.type === "document") {
    return {
      badge: state.badge,
      visible: state.visible,
      panel: {
        ...panel,
        actions: panel.actions?.map(serializeAction),
      },
    };
  }
  if (panel.type === "grid") {
    return {
      badge: state.badge,
      visible: state.visible,
      panel: {
        ...panel,
        ...serializeChange(panel.change),
        cells: panel.cells.map(serializeCell),
        actions: panel.actions?.map(serializeAction),
      },
    };
  }

  if (panel.type === "cards") {
    return {
      badge: state.badge,
      visible: state.visible,
      panel: serializeCardsPanel(panel),
    };
  }

  const { onSubmit, ...list } = panel;
  return {
    badge: state.badge,
    visible: state.visible,
    panel: {
      ...list,
      ...(panel.entry
        ? {
            entry: entrySchema.parse(panel.entry),
            canSubmit: typeof onSubmit === "function",
          }
        : {}),
      ...(panel.scene ? { scene: sceneSchema.parse(panel.scene) } : {}),
      items: panel.items?.map(serializeItem),
      actions: panel.actions?.map(serializeAction),
      sections: panel.sections?.map((section) => ({
        ...section,
        items: section.items.map(serializeItem),
        actions: section.actions?.map(serializeAction),
      })),
    },
  };
}

// =============================================================================
// Mutable Slot State Store
// =============================================================================

/**
 * Extended store interface that allows state mutations
 */
export interface MutableSlotStateStore extends SlotStateStore {
  /** Update state (partial updates supported) */
  setState(partial: Partial<SlotState>): void;
  /** Replace entire state */
  replaceState(state: SlotState): void;
  /** Update just the badge */
  setBadge(badge: number | string | null): void;
  /** Update just the visibility */
  setVisible(visible: boolean): void;
  /** Update just the panel config */
  setPanel(panel: PanelConfig): void;
}

/**
 * Create a mutable slot state store.
 *
 * @param initialState - Initial state for the slot
 * @returns A mutable store that can be used in slot definitions
 */
export function createSlotState(
  initialState: SlotState,
  onListenerError: (error: unknown) => void,
): MutableSlotStateStore {
  let state: SlotState = { ...initialState };
  const listeners = new Set<SlotStateCallback>();

  const notify = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        onListenerError(error);
      }
    }
  };

  return {
    getState(): SlotState {
      return state;
    },

    subscribe(callback: SlotStateCallback): () => void {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },

    setState(partial: Partial<SlotState>): void {
      state = { ...state, ...partial };
      notify();
    },

    replaceState(newState: SlotState): void {
      state = { ...newState };
      notify();
    },

    setBadge(badge: number | string | null): void {
      if (state.badge !== badge) {
        state = { ...state, badge };
        notify();
      }
    },

    setVisible(visible: boolean): void {
      if (state.visible !== visible) {
        state = { ...state, visible };
        notify();
      }
    },

    setPanel(panel: PanelConfig): void {
      state = { ...state, panel };
      notify();
    },
  };
}

// =============================================================================
// Derived Slot State Store
// =============================================================================

/**
 * Options for creating a derived slot state store
 */
export interface DerivedSlotStateOptions<TSource> {
  /** Function to get the source state */
  getSourceState: () => TSource;
  /** Subscribe to source state changes */
  subscribeToSource: (callback: () => void) => () => void;
  /** Derive slot state from source state */
  deriveState: (source: TSource) => SlotState;
}

/**
 * Create a slot state store derived from another state source.
 *
 * This is useful when an extension already has its own state management
 * (like TaskManager) and wants to expose a slot state derived from it.
 *
 * @param options - Configuration for the derived state
 * @returns A read-only slot state store
 */
export function createDerivedSlotState<TSource>(
  options: DerivedSlotStateOptions<TSource>,
): SlotStateStore {
  const { getSourceState, subscribeToSource, deriveState } = options;

  // Version number that increments on each subscription notification
  let version = 0;
  let cachedVersion = -1;
  let cachedSlotState: SlotState | undefined;

  // getState must return a stable reference for useSyncExternalStore
  const getState = (): SlotState => {
    if (version !== cachedVersion || cachedSlotState === undefined) {
      cachedVersion = version;
      const sourceState = getSourceState();
      cachedSlotState = deriveState(sourceState);
    }
    return cachedSlotState;
  };

  return {
    getState,
    subscribe(callback: SlotStateCallback): () => void {
      return subscribeToSource(() => {
        version++;
        callback();
      });
    },
  };
}

// =============================================================================
// Default State Factories
// =============================================================================

/**
 * Create a default hidden slot state
 */
export function createHiddenSlotState(title: string = "Panel"): SlotState {
  return {
    badge: null,
    visible: false,
    panel: {
      type: "list",
      title,
      items: [],
    },
  };
}

/**
 * Create a slot state for a list panel
 */
export function createListSlotState(
  title: string,
  options: {
    badge?: number | string | null;
    visible?: boolean;
    emptyMessage?: string;
  } = {},
): SlotState {
  return {
    badge: options.badge ?? null,
    visible: options.visible ?? true,
    panel: {
      type: "list",
      title,
      items: [],
      emptyMessage: options.emptyMessage,
    },
  };
}

/**
 * Create a slot state for a grid panel
 */
export function createGridSlotState(
  title: string,
  columns: number,
  options: {
    badge?: number | string | null;
    visible?: boolean;
    emptyMessage?: string;
    cells?: GridPanelCell[];
  } = {},
): SlotState {
  return {
    badge: options.badge ?? null,
    visible: options.visible ?? true,
    panel: {
      type: "grid",
      title,
      columns,
      cells: options.cells ?? [],
      emptyMessage: options.emptyMessage,
    },
  };
}

/**
 * Create a slot state for a cards study panel in the front phase
 */
/**
 * Create a slot state for a long-form document panel
 */
export function createDocumentSlotState(
  title: string,
  body: string,
  options: {
    badge?: number | string | null;
    visible?: boolean;
    emptyMessage?: string;
    status?: PanelStatus;
    actions?: PanelAction[];
  } = {},
): SlotState {
  return {
    badge: options.badge ?? null,
    visible: options.visible ?? true,
    panel: {
      type: "document",
      title,
      body,
      emptyMessage: options.emptyMessage,
      status: options.status,
      actions: options.actions,
    },
  };
}

/**
 * Create a slot state for a cards study panel in the front phase
 */
export function createCardsSlotState(
  title: string,
  card: CardsPanelCardBase,
  options: {
    badge?: number | string | null;
    visible?: boolean;
    progress?: PanelProgress;
    answerInput?: Omit<CardsAnswerInput, "id">;
    actions?: PanelAction[];
    onSubmitAnswer?: (answer: string) => void | Promise<void>;
  } = {},
): SlotState {
  const progress = options.progress ?? { current: 1, total: 1 };
  const panel: CardsPanelFront = {
    type: "cards",
    title,
    progress,
    card: { ...card, face: "front" },
    answerInput: {
      id: card.attemptId,
      ...options.answerInput,
    },
    actions: options.actions,
    onSubmitAnswer: options.onSubmitAnswer,
  };
  return {
    badge: options.badge ?? null,
    visible: options.visible ?? true,
    panel,
  };
}
