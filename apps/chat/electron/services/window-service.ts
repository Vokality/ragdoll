import type { HostAppWindow } from "@vokality/ragdoll-extensions";
import { createRateLimit } from "../rate-limit.js";
import { WINDOW_URL } from "../window-page.js";
import { isAuthorizedRenderer } from "./renderer-authority.js";
import {
  isAllowedMainFramePermission,
  isAllowedSubframeNavigation,
  isWindowOpenAllowedFromFrame,
} from "./window-security.js";
import { app, BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type { MainProcessConfig } from "../main-process-config.js";
import type { ExternalNavigationService } from "./external-navigation-service.js";
import type { RendererEventService } from "./renderer-event-service.js";

export type WindowProblem = "unresponsive" | "crashing";
/** Asks the user whether to reload the window, until it works again. */
export type AskToReload = (
  window: BrowserWindow,
  problem: WindowProblem,
  recovered: AbortSignal,
) => Promise<boolean>;

export class WindowService {
  /** A window that crashes more often than this is not fixed by reloading. */
  private readonly mayReload = createRateLimit(3, 60_000);
  private window: BrowserWindow | null = null;
  private creation: Promise<BrowserWindow> | null = null;
  /** The open question about reloading. Aborts when the window works again. */
  private question: AbortController | null = null;
  /** Lumen itself is ending the page's process. */
  private replacing = false;

  private readonly config: MainProcessConfig;
  private readonly navigation: ExternalNavigationService;
  private readonly rendererEvents: RendererEventService;
  private readonly windowChanged: (value: HostAppWindow) => void;
  private readonly askToReload: AskToReload;

  constructor(
    config: MainProcessConfig,
    navigation: ExternalNavigationService,
    rendererEvents: RendererEventService,
    windowChanged: (value: HostAppWindow) => void = () => {},
    askToReload: AskToReload = async () => false,
  ) {
    this.config = config;
    this.navigation = navigation;
    this.rendererEvents = rendererEvents;
    this.windowChanged = windowChanged;
    this.askToReload = askToReload;
  }

  private get pageUrl(): string {
    return this.config.isDevelopment
      ? this.config.developmentServerUrl
      : WINDOW_URL;
  }

  create(): Promise<BrowserWindow> {
    if (this.creation) return this.creation;
    if (this.window && !this.window.isDestroyed())
      return Promise.resolve(this.window);
    const pending = this.createWindow();
    this.creation = pending;
    const release = () => {
      if (this.creation === pending) this.creation = null;
    };
    void pending.then(release, release);
    return pending;
  }

  private async createWindow(): Promise<BrowserWindow> {
    const window = new BrowserWindow({
      ...this.config.window,
      icon: this.config.appIconPath,
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 16 },
      autoHideMenuBar: process.platform !== "darwin",
      webPreferences: {
        preload: this.config.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    this.window = window;
    if (process.platform !== "darwin") {
      window.setAutoHideMenuBar(true);
      window.setMenuBarVisibility(false);
    }
    this.rendererEvents.attach(window);

    // Apps in the conversation run in frames and get no device access; main
    // frame permissions are deny-by-default outside the explicit allowlist.
    const { session } = window.webContents;
    session.setPermissionRequestHandler(
      (_contents, permission, decide, { isMainFrame }) =>
        decide(isAllowedMainFramePermission(permission, isMainFrame)),
    );
    session.setPermissionCheckHandler(
      (_contents, permission, _origin, { isMainFrame }) =>
        isAllowedMainFramePermission(permission, isMainFrame),
    );
    session.setDevicePermissionHandler(() => false);
    window.webContents.setWindowOpenHandler(({ url, referrer }) => {
      const focused = window.webContents.focusedFrame;
      const subframeFocused =
        focused !== null && focused !== window.webContents.mainFrame;
      if (
        isWindowOpenAllowedFromFrame(
          referrer.url,
          window.webContents.getURL() || this.pageUrl,
          subframeFocused,
        )
      ) {
        void this.navigation.open(url);
      }
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      // The page may reload itself.
      if (url === window.webContents.getURL()) return;
      event.preventDefault();
      void this.navigation.open(url);
    });
    window.webContents.on("will-frame-navigate", (details) => {
      if (details.isMainFrame) {
        if (details.url !== window.webContents.getURL()) {
          details.preventDefault();
        }
        return;
      }
      const initiatedByMainFrame =
        details.initiator === window.webContents.mainFrame;
      if (
        !isAllowedSubframeNavigation(
          details.url,
          details.frame?.url,
          initiatedByMainFrame,
        )
      ) {
        details.preventDefault();
      }
    });
    window.webContents.on("render-process-gone", (_event, { reason }) => {
      if (reason === "clean-exit" || this.window !== window) return;
      if (this.replacing) {
        this.replacing = false;
        window.webContents.reload();
        return;
      }
      console.error(`Lumen's window stopped: ${reason}`);
      if (this.mayReload()) {
        this.question?.abort();
        window.webContents.reload();
      } else void this.offerReload(window, "crashing");
    });
    window.on("unresponsive", () => {
      void this.offerReload(window, "unresponsive");
    });
    window.on("responsive", () => {
      this.question?.abort();
    });
    const updateWindow = () => {
      if (this.window !== window || window.isDestroyed()) return;
      this.windowChanged(
        window.isVisible() && !window.isMinimized()
          ? { visibility: "visible", focused: window.isFocused() }
          : { visibility: "hidden", focused: false },
      );
    };
    window.on("focus", updateWindow);
    window.on("blur", updateWindow);
    window.on("show", updateWindow);
    window.on("hide", updateWindow);
    window.on("minimize", updateWindow);
    window.on("restore", updateWindow);
    window.on("closed", () => {
      this.question?.abort();
      this.rendererEvents.detach(window);
      if (this.window === window) {
        this.window = null;
        this.windowChanged({ visibility: "closed", focused: false });
      }
    });
    updateWindow();

    try {
      await window.loadURL(this.pageUrl);
      if (this.config.isDevelopment)
        window.webContents.openDevTools({ mode: "detach" });
    } catch (error) {
      // A failed load must not leave a blank window registered as usable.
      // The closed listener releases both ownership and renderer delivery.
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return window;
  }

  private async offerReload(
    window: BrowserWindow,
    problem: WindowProblem,
  ): Promise<void> {
    if (this.question) return;
    const question = new AbortController();
    this.question = question;
    const reload = await this.askToReload(
      window,
      problem,
      question.signal,
    ).finally(() => {
      this.question = null;
    });
    if (!reload || question.signal.aborted) return;
    if (window.webContents.isCrashed()) {
      window.webContents.reload();
      return;
    }
    // A busy page cannot reload itself. Its process has to end first, and
    // Electron ignores a reload until it has.
    this.replacing = true;
    window.webContents.forcefullyCrashRenderer();
  }

  authorizeIpc(event: IpcMainInvokeEvent): boolean {
    const window = this.window;
    if (!window || window.isDestroyed()) return false;
    return isAuthorizedRenderer(event, {
      sender: window.webContents,
      mainFrame: window.webContents.mainFrame,
      documentUrl: this.pageUrl,
    });
  }

  hasWindow(): boolean {
    return Boolean(this.window && !this.window.isDestroyed());
  }

  /**
   * Bring Lumen in front of other apps. Only for something the user just did,
   * such as choosing a notification or signing in from the browser.
   */
  focus(): void {
    const window = this.window;
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    app.focus({ steal: true });
  }
}
