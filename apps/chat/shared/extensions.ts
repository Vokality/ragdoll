import { listingSchema, type CatalogEntry } from "./marketplace.js";
import { z } from "zod";
import type {
  ConfigValues,
  SerializedSlotState,
} from "@vokality/ragdoll-extensions";
import type {
  DraftSuggestion,
  PanelProgress,
  PresetIconName,
} from "@vokality/ragdoll-extensions/slots";

export const configValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
]);

export const configValuesSchema: z.ZodType<ConfigValues> = z.record(
  z.string(),
  configValueSchema,
);

/** Foreground presentation only. Tool arguments and results stay with the agent. */
export interface ToolActivity {
  label: string;
  icon: PresetIconName | "globe";
  progress?: PanelProgress;
}

export interface ExtensionInfo {
  packageName: string;
  id: string;
  name: string;
  description: string;
  canDisable: boolean;
  activationFailed?: boolean;
  manifest?: Pick<
    CatalogEntry,
    "version" | "capabilities" | "requiredCapabilities" | "optionalCapabilities"
  >;
  hasConfigSchema: boolean;
  hasOAuth: boolean;
}

/** Slot names are stable across reloads. Instance IDs identify the active registration. */
export const slotTargetSchema = z.strictObject({
  slotId: z.string().min(1),
  instanceId: z.string().min(1),
});
export type SlotTarget = z.infer<typeof slotTargetSchema>;

export interface SlotInfo extends SlotTarget {
  suggestion?: DraftSuggestion;
  extensionId: string;
  label: string;
  icon: PresetIconName;
  priority: number;
}

export interface SlotChangeEvent extends SlotTarget {
  extensionId: string;
  /** A failed read withdraws only this card until its next valid update. */
  state: SerializedSlotState | null;
}

export interface OAuthConnectedEvent {
  extensionId: string;
}

export interface OAuthFailedEvent {
  extensionId: string;
  error: string;
}

export const marketplaceSelection = listingSchema.pick({
  id: true,
  sha256: true,
});
export type MarketplaceSelection = z.infer<typeof marketplaceSelection>;
export interface MarketplaceExtension extends CatalogEntry {
  compatible: boolean;
  iconUrl?: string;
  previewUrl?: string;
}

export interface InstalledExtension {
  /** Absent for direct GitHub installs, including existing installations. */
  marketplaceDigest?: string;
  id: string;
  name: string;
  version: string;
  description: string;
  path: string;
  repoUrl: string;
  installedAt: string;
}

export type InstallResult =
  | {
      success: true;
      extensionId: string;
      name: string;
      version: string;
      requiresConfiguration?: boolean;
      message?: string;
    }
  | { success: false; error: string };

export type UpdateCheckResult = {
  extensionId: string;
  currentVersion: string;
  repoUrl: string;
} & (
  | { hasUpdate: false; error: string }
  | {
      hasUpdate: boolean;
      latestVersion: string;
      listing?: MarketplaceExtension;
    }
);
