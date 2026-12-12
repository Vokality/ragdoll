// In-process fixtures exercise the host contract independently of archive installation.
import {
  BUILT_IN_EXTENSIONS,
  defineBuiltInExtension,
} from "../built-in-extensions.js";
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
import { createExtension as createFlashCardsExtension } from "@vokality/ragdoll-extension-flash-cards";
import flashCardsPackageJson from "@vokality/ragdoll-extension-flash-cards/manifest" with { type: "json" };
import { createExtension as createPomodoroExtension } from "@vokality/ragdoll-extension-pomodoro";
import pomodoroPackageJson from "@vokality/ragdoll-extension-pomodoro/manifest" with { type: "json" };
import { createExtension as createTicTacToeExtension } from "@vokality/ragdoll-extension-tic-tac-toe";
import ticTacToePackageJson from "@vokality/ragdoll-extension-tic-tac-toe/manifest" with { type: "json" };
export const contractFixtures = [
  ...BUILT_IN_EXTENSIONS,
  defineBuiltInExtension(pomodoroPackageJson, createPomodoroExtension),
  defineBuiltInExtension(ticTacToePackageJson, createTicTacToeExtension),
  defineBuiltInExtension(flashCardsPackageJson, createFlashCardsExtension),
  defineBuiltInExtension(canvasPackageJson, createCanvasExtension),
  defineBuiltInExtension(manifestWeatherCompanion, createWeatherCompanion),
  defineBuiltInExtension(manifestHabits, createHabits),
  defineBuiltInExtension(manifestGarden, createGarden),
  defineBuiltInExtension(manifestDailyBriefing, createDailyBriefing),
];
