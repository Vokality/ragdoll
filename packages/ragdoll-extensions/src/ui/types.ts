import type {
  ExtensionSlot,
  CanvasPanelConfig,
  DocumentPanelConfig,
  FormPanelConfig,
  CardsAnswerInput,
  CardsPanelCardBase,
  CardsPanelConfig,
  CardsPanelFront,
  PanelProgress,
  PanelFrame,
  PanelStatus,
  CardsPanelResult,
  CardsPanelRevealed,
  GridPanelCell,
  GridPanelConfig,
  GridPanelResult,
  ItemStatus,
  ScenePanelConfig,
  ListPanelConfig,
  ListPanelItem,
  ListPanelSection,
  PanelAction,
  PanelConfig,
  PresetIconName,
  SlotState,
  SlotStateCallback,
  SlotStateStore,
} from "../slots.js";

export type {
  CanvasPanelConfig,
  DocumentPanelConfig,
  FormPanelConfig,
  CardsAnswerInput,
  CardsPanelCardBase,
  CardsPanelConfig,
  CardsPanelFront,
  PanelProgress,
  PanelFrame,
  PanelStatus,
  CardsPanelResult,
  CardsPanelRevealed,
  GridPanelCell,
  GridPanelConfig,
  GridPanelResult,
  ItemStatus,
  ScenePanelConfig,
  ListPanelConfig,
  ListPanelItem,
  ListPanelSection,
  PanelAction,
  PanelConfig,
  PresetIconName,
  SlotState,
  SlotStateCallback,
  SlotStateStore,
};

export type SlotIcon = PresetIconName;
export type ExtensionUISlot = ExtensionSlot;

export type SlotRegistryEventType =
  "slot:registered" | "slot:unregistered" | "slots:changed";

export interface SlotRegistryEvent {
  type: SlotRegistryEventType;
  slotId: string;
  timestamp: number;
}

export type SlotRegistryEventCallback = (event: SlotRegistryEvent) => void;

export interface SlotButtonProps {
  slot: ExtensionUISlot;
  isActive?: boolean;
  onClick?: () => void;
}

export interface SlotPanelProps {
  slot: ExtensionUISlot;
  onClose: () => void;
}
