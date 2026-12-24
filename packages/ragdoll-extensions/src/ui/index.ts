/**
 * Extension UI Module
 *
 * Provides components and utilities for extensions to contribute UI elements
 * to the application. Extensions can register UI slots that appear in the
 * slot bar, each with an icon button and an associated panel.
 *
 * @example
 * ```tsx
 * import {
 *   SlotBar,
 *   createSlotState,
 *   createDerivedSlotState,
 *   useSlotState,
 *   type ExtensionUISlot,
 * } from "@vokality/ragdoll-extensions/ui";
 *
 * // Create a slot with managed state
 * const slotState = createSlotState(
 *   {
 *     badge: 0,
 *     visible: false,
 *     panel: { type: "list", title: "My Items", items: [] },
 *   },
 *   reportError,
 * );
 *
 * const mySlot: ExtensionUISlot = {
 *   id: "my-extension.main",
 *   label: "My Extension",
 *   icon: "star",
 *   priority: 0,
 *   state: slotState,
 * };
 *
 * // Use in app
 * function App() {
 *   return <SlotBar slots={[mySlot]} />;
 * }
 * ```
 */

// =============================================================================
// Types
// =============================================================================

export type {
  // Icon types
  PresetIconName,
  SlotIcon,

  // Panel item types
  ItemStatus,
  ListPanelItem,
  PanelAction,
  ListPanelSection,
  GridPanelCell,
  GridPanelResult,
  PanelProgress,
  PanelFrame,
  PanelStatus,
  CardsPanelResult,
  CardsPanelCardBase,
  CardsAnswerInput,
  CardsPanelFront,
  CardsPanelRevealed,

  // Panel configuration types
  ScenePanelConfig,
  ListPanelConfig,
  GridPanelConfig,
  CardsPanelConfig,
  DocumentPanelConfig,
  FormPanelConfig,
  PanelConfig,

  // Slot state types
  SlotState,
  SlotStateCallback,
  SlotStateStore,

  // Slot definition types
  ExtensionUISlot,

  // Registry types
  SlotRegistryEventType,
  SlotRegistryEvent,
  SlotRegistryEventCallback,

  // Component prop types
  SlotButtonProps,
  SlotPanelProps,
} from "./types.js";

// =============================================================================
// State Management
// =============================================================================

export {
  createSlotState,
  createDerivedSlotState,
  createHiddenSlotState,
  createListSlotState,
  createGridSlotState,
  createCardsSlotState,
  createDocumentSlotState,
  type MutableSlotStateStore,
  type DerivedSlotStateOptions,
} from "./create-slot-state.js";

// =============================================================================
// React Hooks
// =============================================================================

export {
  useSlotState,
  useSlotStateStore,
  useSlotBadge,
  useSlotVisible,
  useSlotRegistry,
  useVisibleSlots,
  useActiveSlot,
  type SlotRegistry,
} from "./hooks.js";

// =============================================================================
// React Components
// =============================================================================

export { SlotButton, SlotButtonStateless } from "./slot-button.js";
export {
  SlotPanel,
  SlotPanelBase,
  InlineSlotPanel,
  EmbeddedPanel,
} from "./slot-panel.js";
export {
  SlotBar,
  ControlledSlotBar,
  type SlotBarProps,
  type ControlledSlotBarProps,
} from "./slot-bar.js";

// =============================================================================
// Icons
// =============================================================================

export { presetIcons, getSlotIcon } from "./slot-icons.js";
export type { IconProps } from "./icons.js";

export { CanvasPanel } from "./canvas-panel.js";
export type { CanvasPanelConfig } from "./types.js";
export type { CanvasDocument, CanvasElement } from "../canvas.js";

export { PanelMotion } from "./use-panel-change.js";
export { RenderBoundary } from "./render-boundary.js";
