import type { HostContext } from "@vokality/ragdoll-extensions";

/** Only display decisions cross the renderer boundary. */
export interface HostPresentation {
  readonly offline: boolean;
  readonly motion: "full" | "quiet" | "reduced" | "paused";
}

export function hostPresentation({
  lifecycle,
  power,
  appWindow,
  connectivity,
}: HostContext): HostPresentation {
  return {
    offline: connectivity.link === "offline",
    motion:
      lifecycle.phase === "suspending" || appWindow.visibility !== "visible"
        ? "paused"
        : power.saver === "on"
          ? "reduced"
          : appWindow.focused
            ? "full"
            : "quiet",
  };
}
