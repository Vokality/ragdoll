import { withDeadline } from "@vokality/ragdoll-extensions";

/** Long enough to save work, short enough that nobody reaches for Force Quit. */
const CLEANUP_MS = 8_000;

/** Holds Electron's quit event until application cleanup settles or runs out of time. */
export class QuitCoordinator {
  private state: "running" | "stopping" | "stopped" = "running";

  constructor(
    private readonly cleanup: () => Promise<void>,
    private readonly quit: () => void,
    private readonly reportError: (error: unknown) => void,
    private readonly cleanupMs = CLEANUP_MS,
  ) {}

  get isQuitting(): boolean {
    return this.state !== "running";
  }

  readonly beforeQuit = (event: { preventDefault(): void }): void => {
    if (this.state === "stopped") return;
    event.preventDefault();
    if (this.state === "stopping") return;
    this.state = "stopping";
    void this.finish();
  };

  private async finish(): Promise<void> {
    try {
      await withDeadline(
        this.cleanup(),
        this.cleanupMs,
        "Lumen quit before everything had stopped.",
      );
    } catch (error) {
      this.reportError(error);
    }
    // Cmd-Q and the Dock raise the event from native code, which runs promise
    // callbacks before it reads preventDefault(). A quit requested in there is
    // cancelled along with the event, and the app stays open without a window.
    // Wait until the event has returned.
    await new Promise<void>((resolve) => setImmediate(resolve));
    this.state = "stopped";
    this.quit();
  }
}
