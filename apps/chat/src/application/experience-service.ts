import type { HostPresentation } from "../../shared/host-presentation";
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
  | "getToolActivity"
  | "onToolActivityChanged"
  | "getExperience"
  | "beginExperience"
  | "saveProfile"
  | "onExperienceChanged"
  | "onCharacterReaction"
  | "cancelMessage"
>;
export class ExperienceService {
  private snapshot: ExperienceSnapshot | null = null;
  private version = 0;
  private readonly listeners = new Set<() => void>();
  constructor(private readonly api: Gateway) {}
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
  ) => {
    let awaitingSnapshot = true;
    const stop = this.api.onToolActivityChanged((next) => {
      awaitingSnapshot = false;
      listener(next);
    });
    void this.api.getToolActivity().then(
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
  };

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
