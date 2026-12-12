import { createExtension as createDailyBriefing } from "@vokality/ragdoll-extension-daily-briefing";
import manifestDailyBriefing from "@vokality/ragdoll-extension-daily-briefing/manifest" with { type: "json" };
import { createExtension as createGarden } from "@vokality/ragdoll-extension-garden";
import manifestGarden from "@vokality/ragdoll-extension-garden/manifest" with { type: "json" };
import { createExtension as createHabits } from "@vokality/ragdoll-extension-habits";
import manifestHabits from "@vokality/ragdoll-extension-habits/manifest" with { type: "json" };
import { createExtension as createWeatherCompanion } from "@vokality/ragdoll-extension-weather-companion";
import manifestWeatherCompanion from "@vokality/ragdoll-extension-weather-companion/manifest" with { type: "json" };
import { createExtension as createCanvasExtension } from "@vokality/ragdoll-extension-canvas";
import canvasPackageJson from "@vokality/ragdoll-extension-canvas/manifest" with { type: "json" };
import { createExtension as createCharacterExtension } from "@vokality/ragdoll-extension-character";
import characterPackageJson from "@vokality/ragdoll-extension-character/manifest" with { type: "json" };
import { createExtension as createFlashCardsExtension } from "@vokality/ragdoll-extension-flash-cards";
import flashCardsPackageJson from "@vokality/ragdoll-extension-flash-cards/manifest" with { type: "json" };
import { createExtension as createNotesExtension } from "@vokality/ragdoll-extension-notes";
import notesPackageJson from "@vokality/ragdoll-extension-notes/manifest" with { type: "json" };
import { createExtension as createPomodoroExtension } from "@vokality/ragdoll-extension-pomodoro";
import pomodoroPackageJson from "@vokality/ragdoll-extension-pomodoro/manifest" with { type: "json" };
import { createExtension as createTasksExtension } from "@vokality/ragdoll-extension-tasks";
import tasksPackageJson from "@vokality/ragdoll-extension-tasks/manifest" with { type: "json" };
import { createExtension as createTicTacToeExtension } from "@vokality/ragdoll-extension-tic-tac-toe";
import ticTacToePackageJson from "@vokality/ragdoll-extension-tic-tac-toe/manifest" with { type: "json" };
import { createExtension as createWorkingListExtension } from "@vokality/ragdoll-extension-working-list";
import workingListPackageJson from "@vokality/ragdoll-extension-working-list/manifest" with { type: "json" };
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import type { RagdollExtension } from "@vokality/ragdoll-extensions";
import type { BuiltInExtensionDefinition } from "./services/extension-manager.js";

function defineBuiltInExtension(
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
  defineBuiltInExtension(pomodoroPackageJson, createPomodoroExtension),
  defineBuiltInExtension(ticTacToePackageJson, createTicTacToeExtension),
  defineBuiltInExtension(flashCardsPackageJson, createFlashCardsExtension),
  defineBuiltInExtension(canvasPackageJson, createCanvasExtension),
  defineBuiltInExtension(manifestWeatherCompanion, createWeatherCompanion),
  defineBuiltInExtension(manifestHabits, createHabits),
  defineBuiltInExtension(manifestGarden, createGarden),
  defineBuiltInExtension(manifestDailyBriefing, createDailyBriefing),
] as const satisfies readonly BuiltInExtensionDefinition[];
