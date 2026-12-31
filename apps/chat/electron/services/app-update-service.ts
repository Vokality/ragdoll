import type { HostTimersCapability } from "@vokality/ragdoll-extensions";
import { availableAppUpdate, type AppUpdate } from "../../shared/app-update.js";

const CHECK_INTERVAL = 6 * 60 * 60 * 1000;

type UpdateMode = "automatic" | "deb" | "portable";

export function updateMode(
  packaged: boolean,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): UpdateMode | undefined {
  if (!packaged) return;
  switch (platform) {
    case "darwin":
      return "automatic";
    case "win32":
      return env.PORTABLE_EXECUTABLE_FILE ? "portable" : "automatic";
    case "linux":
      return env.APPIMAGE ? "automatic" : "deb";
  }
}

export interface UpdateClient {
  check(): Promise<string | null>;
  download(): Promise<void>;
  install(): void;
  openReleases(): Promise<void>;
  quit(): void;
}

/** Own a single check or staged installer for the entire Electron process. */
export class AppUpdateService {
  private state: AppUpdate;
  private stopped = false;
  private notify?: (update: AppUpdate) => void;
  private readonly client: UpdateClient;
  private readonly mode: UpdateMode;

  constructor(installed: string, mode: UpdateMode, client: UpdateClient) {
    this.state = { installed, status: "idle" };
    this.mode = mode;
    this.client = client;
  }

  start(
    timers: Pick<HostTimersCapability, "setInterval">,
    notify: (update: AppUpdate) => void,
  ) {
    this.notify = notify;
    void this.check();
    timers.setInterval(() => void this.check(), CHECK_INTERVAL);
  }

  get snapshot() {
    return this.state;
  }

  private publish(state: AppUpdate) {
    if (this.stopped) return;
    this.state = state;
    this.notify?.(state);
  }

  async check() {
    const { installed, status } = this.state;
    if (
      this.stopped ||
      !["idle", "current", "failed", "manual"].includes(status)
    )
      return;
    this.publish({ installed, status: "checking" });
    try {
      const version = await this.client.check();
      if (this.stopped) return;
      if (!version) return this.publish({ installed, status: "current" });
      if (this.mode !== "automatic")
        return this.publish({
          installed,
          status: "manual",
          version,
          format: this.mode,
        });
      this.publish({ installed, status: "downloading", version });
      await this.client.download();
      this.publish({ installed, status: "ready", version });
    } catch {
      this.publish({ installed, status: "failed" });
    }
  }

  async apply(version: string) {
    const state = availableAppUpdate(this.state);
    if (this.stopped || !state || state.version !== version) return;
    if (state.status === "manual") return this.client.openReleases();
    this.publish({ installed: state.installed, status: "restarting", version });
    this.client.quit();
  }

  stop() {
    this.stopped = true;
    this.notify = undefined;
  }

  /** Called only after QuitCoordinator has drained in-flight work. */
  finishQuit() {
    if (this.state.status === "restarting") this.client.install();
    else this.client.quit();
  }
}
