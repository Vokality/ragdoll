import { z } from "zod";

export const presetIconSchema = z.enum([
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
export type PresetIconName = z.infer<typeof presetIconSchema>;
