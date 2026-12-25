import { z } from "zod";

export type PresetIconName =
  | "checklist"
  | "timer"
  | "calendar"
  | "bell"
  | "settings"
  | "bookmark"
  | "flag"
  | "star"
  | "music"
  | "grid"
  | "canvas"
  | "notebook"
  | "cards"
  | "list"
  | "forecast"
  | "sprout"
  | "habit"
  | "briefing"
  | "game";

export const presetIconSchema: z.ZodType<PresetIconName> = z.enum([
  "checklist",
  "timer",
  "calendar",
  "bell",
  "settings",
  "bookmark",
  "flag",
  "star",
  "music",
  "grid",
  "canvas",
  "notebook",
  "cards",
  "list",
  "forecast",
  "sprout",
  "habit",
  "briefing",
  "game",
]);
