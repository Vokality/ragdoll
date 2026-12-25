import {
  createHostContext,
  type HostContext,
  type HostAppWindow,
  type HostConnectivity,
  type HostPower,
} from "@vokality/ragdoll-extensions";
import {
  hostPresentation,
  type HostPresentation,
} from "../../shared/host-presentation.js";

export interface DeviceReading {
  source: HostPower["source"];
  link: HostConnectivity["link"];
}

export interface TransferPreferences {
  saver: HostPower["saver"];
  cost: HostConnectivity["cost"];
}

const SETTLE_MS = 1500;
const canConnect = (s: HostContext) =>
  s.lifecycle.phase === "running" && s.connectivity.link !== "offline";

/** Native adapters provide facts. Only the host can schedule work after a wake or reconnect. */
export class HostContextService {
  private readonly context = createHostContext(console.error);
  readonly signals = this.context.signals;
  private settling?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private reading = 0;
  private readonly stop: () => void;

  private readonly sample: () => DeviceReading;
  private readonly preferences: () => Promise<TransferPreferences>;
  private readonly onPresentation: (value: HostPresentation) => void;
  private readonly onFocus: (focused: boolean) => void;
  private readonly onReconnect: () => void;

  constructor(
    sample: () => DeviceReading,
    preferences: () => Promise<TransferPreferences>,
    onPresentation: (value: HostPresentation) => void,
    onFocus: (focused: boolean) => void,
    onReconnect: () => void,
  ) {
    this.sample = sample;
    this.preferences = preferences;
    this.onPresentation = onPresentation;
    this.onFocus = onFocus;
    this.onReconnect = onReconnect;
    this.refresh();
    this.stop = this.context.snapshot.subscribe((current, previous) => {
      const next = hostPresentation(current);
      const prior = hostPresentation(previous);
      const woke =
        previous.lifecycle.wakeSequence !== current.lifecycle.wakeSequence;
      if (!canConnect(current) || !canConnect(previous) || woke) {
        clearTimeout(this.settling);
        this.settling = undefined;
        if (canConnect(current)) {
          this.settling = setTimeout(() => {
            this.settling = undefined;
            if (this.backgroundReady()) this.onReconnect();
          }, SETTLE_MS);
        }
      }
      if (next.offline !== prior.offline || next.motion !== prior.motion)
        this.onPresentation(next);
      if (current.appWindow.focused !== previous.appWindow.focused)
        this.onFocus(current.appWindow.focused);
    });
  }

  presentation() {
    return hostPresentation(this.context.snapshot.getSnapshot());
  }
  backgroundReady = () =>
    !this.disposed &&
    !this.settling &&
    canConnect(this.context.snapshot.getSnapshot());

  windowChanged(appWindow: HostAppWindow) {
    if (this.disposed) return;
    if (
      appWindow.focused &&
      this.signals.lifecycle.getSnapshot().phase === "running"
    )
      this.refresh(false, appWindow);
    else this.context.update({ appWindow });
  }

  refreshLink() {
    if (
      this.disposed ||
      this.signals.lifecycle.getSnapshot().phase === "suspending"
    )
      return;
    if (this.signals.connectivity.getSnapshot().link !== this.sample().link)
      this.refresh();
  }

  suspend() {
    if (this.disposed) return;
    this.reading++;
    this.context.update({
      lifecycle: {
        ...this.signals.lifecycle.getSnapshot(),
        phase: "suspending",
      },
    });
  }

  refresh(woke = false, appWindow?: HostAppWindow) {
    const previous = this.context.snapshot.getSnapshot();
    if (this.disposed || (!woke && previous.lifecycle.phase === "suspending"))
      return;
    const { source, link } = this.sample();
    const revision = ++this.reading;
    this.context.update({
      lifecycle: woke
        ? {
            phase: "running",
            wakeSequence: previous.lifecycle.wakeSequence + 1,
          }
        : previous.lifecycle,
      power: { ...previous.power, source },
      connectivity: {
        link,
        cost:
          link === "available" && previous.connectivity.link === link && !woke
            ? previous.connectivity.cost
            : "unknown",
      },
      appWindow: appWindow ?? previous.appWindow,
    });
    void this.preferences().then(({ saver, cost }) => {
      if (this.disposed || revision !== this.reading) return;
      this.context.update({
        power: { source, saver },
        connectivity: { link, cost: link === "available" ? cost : "unknown" },
      });
    }, console.error);
  }

  destroy() {
    this.disposed = true;
    this.stop();
    clearTimeout(this.settling);
  }
}
