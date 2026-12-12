/** These former built-ins retain their storage IDs and trusted host roles. */
export const firstPartyIds = [
  "garden",
  "canvas",
  "weather-companion",
  "daily-briefing",
  "habits",
  "pomodoro",
  "flash-cards",
  "tic-tac-toe",
] as const;
export type FirstPartyId = (typeof firstPartyIds)[number];
export const firstPartyRepository = "Vokality/ragdoll";
export function isFirstPartyId(id: string): id is FirstPartyId {
  return firstPartyIds.some((candidate) => candidate === id);
}
