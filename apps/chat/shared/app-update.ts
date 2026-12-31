/** Only public status crosses the main window bridge. */
export type AppUpdate = { installed: string } & (
  | { status: "idle" | "checking" | "current" | "failed" }
  | { status: "downloading" | "ready" | "restarting"; version: string }
  | { status: "manual"; version: string; format: "portable" | "deb" }
);

export function availableAppUpdate(update: AppUpdate | null) {
  return update?.status === "ready" || update?.status === "manual"
    ? update
    : null;
}
