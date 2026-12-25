import type { NotificationRequest } from "@vokality/ragdoll-extensions";

/** The part of Electron's Notification this service uses. */
export interface NativeNotification {
  on(event: "show" | "click" | "close", listener: () => void): unknown;
  on(
    event: "failed",
    listener: (event: unknown, error: string) => void,
  ): unknown;
  show(): void;
}

/** Electron drops the click handler of a collected notification. */
const RETAINED_NOTIFICATIONS = 50;

/**
 * Shows notifications and opens the owning card when one is selected. The
 * system can refuse to show one, for example when the user turned them off, and
 * only says so after the attempt.
 */
export class NotificationService {
  private readonly shown = new Set<NativeNotification>();
  private blocked = false;

  private readonly create: (
    options: Pick<NotificationRequest, "title" | "body" | "silent">,
  ) => NativeNotification;
  private readonly open: (slotId: string | null) => Promise<void>;
  private readonly reportError: (error: unknown) => void;
  private readonly blockedChanged: (blocked: boolean) => void;

  constructor(
    create: (
      options: Pick<NotificationRequest, "title" | "body" | "silent">,
    ) => NativeNotification,
    open: (slotId: string | null) => Promise<void>,
    reportError: (error: unknown) => void,
    blockedChanged: (blocked: boolean) => void,
  ) {
    this.create = create;
    this.open = open;
    this.reportError = reportError;
    this.blockedChanged = blockedChanged;
  }

  /** Whether the system refused the latest notification. */
  readonly isBlocked = () => this.blocked;

  show({ title, body, silent }: NotificationRequest, slotId: string | null) {
    const notification = this.create({ title, body, silent });
    const release = () => this.shown.delete(notification);
    notification.on("click", () => {
      release();
      void this.open(slotId).catch(this.reportError);
    });
    notification.on("close", release);
    notification.on("show", () => this.setBlocked(false));
    notification.on("failed", (_event, error) => {
      release();
      this.reportError(new Error(error));
      this.setBlocked(true);
    });
    this.shown.add(notification);
    // The system does not report every dismissal, so bound what is kept.
    const [oldest] = this.shown;
    if (oldest && this.shown.size > RETAINED_NOTIFICATIONS)
      this.shown.delete(oldest);
    notification.show();
  }

  private setBlocked(blocked: boolean) {
    if (blocked === this.blocked) return;
    this.blocked = blocked;
    this.blockedChanged(blocked);
  }
}
