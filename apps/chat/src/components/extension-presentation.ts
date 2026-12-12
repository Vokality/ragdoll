import type { PresetIconName } from "@vokality/ragdoll-extensions/ui";
import type { CatalogEntry } from "../../shared/marketplace";
export const included = new Map<
  string,
  [PresetIconName, CatalogEntry["category"], string]
>([
  ["garden", ["sprout", "Wellbeing", "How is my garden growing?"]],
  ["canvas", ["canvas", "Creativity", "Draw a sleepy cat on the canvas."]],
  [
    "weather-companion",
    ["forecast", "Utilities", "What’s the forecast for Amsterdam?"],
  ],
  [
    "daily-briefing",
    ["briefing", "Productivity", "Show me my daily briefing."],
  ],
  ["habits", ["habit", "Wellbeing", "Help me start a daily reading habit."]],
  ["pomodoro", ["timer", "Productivity", "Start a focus session."]],
  ["flash-cards", ["cards", "Learning", "Quiz me on five French greetings."]],
  ["tic-tac-toe", ["game", "Games", "Let’s play tic-tac-toe."]],
  ["tasks", ["checklist", "Productivity", "Add a task to buy groceries."]],
  ["notes", ["notebook", "Productivity", "Save a note about my trip."]],
  ["working-list", ["list", "Productivity", "Start a packing list."]],
  ["character", ["star", "Creativity", "Give me a wink."]],
]);
