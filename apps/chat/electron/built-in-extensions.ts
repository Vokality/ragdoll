import { createExtension as createCharacterExtension } from "@vokality/ragdoll-extension-character";
import characterPackageJson from "@vokality/ragdoll-extension-character/manifest" with { type: "json" };
import { createExtension as createNotesExtension } from "@vokality/ragdoll-extension-notes";
import notesPackageJson from "@vokality/ragdoll-extension-notes/manifest" with { type: "json" };
import { createExtension as createTasksExtension } from "@vokality/ragdoll-extension-tasks";
import tasksPackageJson from "@vokality/ragdoll-extension-tasks/manifest" with { type: "json" };
import { createExtension as createWorkingListExtension } from "@vokality/ragdoll-extension-working-list";
import workingListPackageJson from "@vokality/ragdoll-extension-working-list/manifest" with { type: "json" };
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import type { RagdollExtension } from "@vokality/ragdoll-extensions";
import type { BuiltInExtensionDefinition } from "./services/extension-manager.js";

export function defineBuiltInExtension(
  packageJson: unknown,
  createExtension: () => RagdollExtension,
): BuiltInExtensionDefinition {
  const descriptor = createExtensionPackageDescriptor(
    parseExtensionPackageJson(JSON.stringify(packageJson)),
  );
  if (!descriptor) throw new Error("Built-in package is not an extension");
  return { descriptor, createExtension };
}

// Host-owned credentials are keyed by extension ID. A new package must
// never inherit a former built-in's configuration or OAuth tokens.
export const RETIRED_BUILT_IN_IDS: ReadonlySet<string> = new Set(["spotify"]);

export const BUILT_IN_EXTENSIONS = [
  defineBuiltInExtension(characterPackageJson, createCharacterExtension),
  defineBuiltInExtension(tasksPackageJson, createTasksExtension),
  defineBuiltInExtension(workingListPackageJson, createWorkingListExtension),
  defineBuiltInExtension(notesPackageJson, createNotesExtension),
] as const satisfies readonly BuiltInExtensionDefinition[];
