import type { HostPresentation } from "../../shared/host-presentation";
import type { AppUpdate } from "../../shared/app-update";
import type { ToolActivity } from "../../shared/extensions";
import type { ElectronAPI } from "../../shared/ipc";
import type {
  ExperienceSnapshot,
  ProfileEdit,
  CharacterReaction,
} from "../../shared/profile";

type Gateway = Pick<
  ElectronAPI,
  | "getHostPresentation"
  | "onHostPresentationChanged"
  | "refreshConnectivity"
  | "getAppUpdate"
  | "onAppUpdateChanged"
  | "checkAppUpdate"
  | "applyAppUpdate"
  | "getToolActivity"
  | "onToolActivityChanged"
  | "getNotificationsBlocked"
  | "onNotificationsBlockedChanged"
  | "getStoppedExtension"
  | "onStoppedExtensionChanged"
  | "getExperience"
  | "beginExperience"
  | "saveProfile"
  | "onExperienceChanged"
  | "onCharacterReaction"
  | "cancelMessage"
>;

/** Reads the current value, then follows changes. A change beats a slow read. */
function watch<T>(
  subscribe: (callback: (value: T) => void) => () => void,
  read: () => Promise<T>,
  listener: (value: T) => void,
  reportError: (error: unknown) => void,
): () => void {
  let awaitingSnapshot = true;
  const stop = subscribe((next) => {
    awaitingSnapshot = false;
    listener(next);
  });
  void read().then(
    (initial) => {
      if (awaitingSnapshot) listener(initial);
    },
    (error) => {
      if (awaitingSnapshot) reportError(error);
    },
  );
  return () => {
    awaitingSnapshot = false;
    stop();
  };
}

export class ExperienceService {
  private snapshot: ExperienceSnapshot | null = null;
  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly api: Gateway;

  constructor(api: Gateway) {
    this.api = api;
  }
  readonly getSnapshot = () => this.snapshot;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly refresh = async () => {
    const version = ++this.version;
    const snapshot = await this.api.getExperience();
    if (version !== this.version) return;
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  };
  start(reportError: (error: unknown) => void): () => void {
    let active = true;
    const refresh = () => {
      if (active) void this.refresh().catch(reportError);
    };
    const unsubscribe = this.api.onExperienceChanged(refresh);
    refresh();
    void this.api.beginExperience().then(refresh, reportError);
    return () => {
      active = false;
      this.version += 1;
      unsubscribe();
    };
  }
  readonly watchPresentation = (
    listener: (value: HostPresentation) => void,
    reportError: (error: unknown) => void,
  ) => {
    let initial = true;
    const stop = this.api.onHostPresentationChanged((value) => {
      initial = false;
      listener(value);
    });
    void this.api.getHostPresentation().then((value) => {
      if (initial) listener(value);
    }, reportError);
    const refresh = () =>
      void this.api.refreshConnectivity().catch(reportError);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      initial = false;
      stop();
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  };
  readonly watchActivity = (
    listener: (next: ToolActivity | null) => void,
    reportError: (error: unknown) => void,
  ) =>
    watch(
      this.api.onToolActivityChanged,
      this.api.getToolActivity,
      listener,
      reportError,
    );
  readonly watchAppUpdate = (
    listener: (update: AppUpdate | null) => void,
    reportError: (error: unknown) => void,
  ) =>
    watch(
      this.api.onAppUpdateChanged,
      this.api.getAppUpdate,
      listener,
      reportError,
    );

  checkAppUpdate() {
    return this.api.checkAppUpdate();
  }
  applyAppUpdate(version: string) {
    return this.api.applyAppUpdate(version);
  }
  /** Reports whether the system is refusing to show Lumen's notifications. */
  readonly watchNotificationsBlocked = (
    listener: (blocked: boolean) => void,
    reportError: (error: unknown) => void,
  ) =>
    watch(
      this.api.onNotificationsBlockedChanged,
      this.api.getNotificationsBlocked,
      listener,
      reportError,
    );
  /** Reports the name of an extension that is off because it kept stopping. */
  readonly watchStoppedExtension = (
    listener: (name: string | null) => void,
    reportError: (error: unknown) => void,
  ) =>
    watch(
      this.api.onStoppedExtensionChanged,
      this.api.getStoppedExtension,
      listener,
      reportError,
    );

  reactions(callback: (reaction: CharacterReaction) => void) {
    return this.api.onCharacterReaction(callback);
  }
  async save(input: ProfileEdit): Promise<void> {
    await this.api.saveProfile(input);
    await this.refresh();
  }
  async cancel(): Promise<void> {
    const result = await this.api.cancelMessage();
    if (!result.success) throw new Error(result.error);
  }
  async retry(): Promise<void> {
    await this.api.beginExperience();
    await this.refresh();
  }
}
