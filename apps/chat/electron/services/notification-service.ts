import type { NotificationRequest } from "@vokality/ragdoll-extensions";

/** The part of Electron's Notification this service uses. */
export interface NativeNotification {
  on(event: "click" | "close", listener: () => void): unknown;
  show(): void;
}

/** Electron drops the click handler of a collected notification. */
const RETAINED_NOTIFICATIONS = 50;

/** Shows extension notifications and opens the owning card when selected. */
export class NotificationService {
  private readonly shown = new Set<NativeNotification>();

  constructor(
    private readonly create: (
      options: Pick<NotificationRequest, "title" | "body" | "silent">,
    ) => NativeNotification,
    private readonly open: (slotId: string | null) => Promise<void>,
    private readonly reportError: (error: unknown) => void,
  ) {}

  show({ title, body, silent }: NotificationRequest, slotId: string | null) {
    const notification = this.create({ title, body, silent });
    const release = () => this.shown.delete(notification);
    notification.on("click", () => {
      release();
      void this.open(slotId).catch(this.reportError);
    });
    notification.on("close", release);
    this.shown.add(notification);
    // The system does not report every dismissal, so bound what is kept.
    const [oldest] = this.shown;
    if (oldest && this.shown.size > RETAINED_NOTIFICATIONS)
      this.shown.delete(oldest);
    notification.show();
  }
}
