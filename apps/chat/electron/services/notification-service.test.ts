import { expect, it } from "bun:test";
import { createExtension, createSlotState } from "@vokality/ragdoll-extensions";
import type { NotificationRequest } from "@vokality/ragdoll-extensions";
import { createTestExtensionManager } from "../test-support/test-extension-manager.js";
import {
  NotificationService,
  type NativeNotification,
} from "./notification-service.js";

class FakeNotification implements NativeNotification {
  shown = false;
  private readonly listeners = new Map<
    string,
    (event: unknown, error: string) => void
  >();
  on(event: string, listener: (event: unknown, error: string) => void) {
    this.listeners.set(event, listener);
  }
  show() {
    this.shown = true;
  }
  emit(event: "show" | "click" | "close" | "failed", error = "") {
    this.listeners.get(event)?.({}, error);
  }
}

it("opens the owning card when a notification is selected and reports a failed open", async () => {
  const created: FakeNotification[] = [];
  const opened: (string | null)[] = [];
  const errors: unknown[] = [];
  const service = new NotificationService(
    () => {
      const notification = new FakeNotification();
      created.push(notification);
      return notification;
    },
    async (slotId) => {
      opened.push(slotId);
      if (slotId === "gone") throw new Error("Window closed");
    },
    (error) => errors.push(error),
    () => undefined,
  );
  service.show({ title: "Stretch", body: "Time to move" }, "habits.main");
  service.show({ title: "Old", body: "Card removed" }, "gone");
  service.show({ title: "Ignored", body: "Dismissed" }, null);
  expect(created.map(({ shown }) => shown)).toEqual([true, true, true]);
  created[2]?.emit("close");
  expect(opened).toEqual([]);
  created[0]?.emit("click");
  created[1]?.emit("click");
  await Bun.sleep(0);
  expect(opened).toEqual(["habits.main", "gone"]);
  expect(errors).toEqual([new Error("Window closed")]);
});

it("says when the system refuses to show notifications, until one appears", () => {
  const created: FakeNotification[] = [];
  const changes: boolean[] = [];
  const errors: unknown[] = [];
  const service = new NotificationService(
    () => {
      const notification = new FakeNotification();
      created.push(notification);
      return notification;
    },
    async () => undefined,
    (error) => errors.push(error),
    (blocked) => changes.push(blocked),
  );
  for (const title of ["First", "Second", "Third"])
    service.show({ title, body: "Due" }, null);
  expect(service.isBlocked()).toBe(false);
  created[0]?.emit("failed", "Not allowed");
  created[1]?.emit("failed", "Not allowed");
  expect(service.isBlocked()).toBe(true);
  expect(errors).toEqual([new Error("Not allowed"), new Error("Not allowed")]);
  created[2]?.emit("show");
  expect(service.isBlocked()).toBe(false);
  expect(changes).toEqual([true, false]);
});

it("points an extension's notifications only at its own cards", async () => {
  const targets: (string | null)[] = [];
  const slot = (id: string) => ({
    id,
    label: id,
    icon: "star" as const,
    priority: 0,
    state: createSlotState(
      {
        badge: null,
        visible: true,
        panel: { type: "list" as const, title: id, items: [] },
      },
      () => undefined,
    ),
  });
  const notifiers = new Map<string, (request: NotificationRequest) => void>();
  const definition = (id: string, slots: string[]) => ({
    descriptor: {
      packageName: `@example/${id}`,
      extensionId: id,
      name: id,
      version: "1.0.0",
      canDisable: false,
      capabilities: ["slots" as const],
      requiredCapabilities: ["notifications" as const],
      optionalCapabilities: [],
    },
    createExtension: () =>
      createExtension({
        id,
        name: id,
        version: "1.0.0",
        requiredCapabilities: ["notifications"],
        createRuntime: (host) => {
          if (host.notifications) notifiers.set(id, host.notifications);
          return { slots: slots.map(slot) };
        },
      }),
  });
  const manager = createTestExtensionManager({
    builtInExtensions: [
      definition("single", ["single.main"]),
      definition("double", ["double.one", "double.two"]),
    ],
    onNotification: (_request, slotId) => targets.push(slotId),
  });
  try {
    await manager.initialize();
    const message = { title: "Reminder", body: "Now" };
    notifiers.get("single")?.(message);
    notifiers.get("double")?.(message);
    notifiers.get("double")?.({ ...message, slotId: "double.two" });
    notifiers.get("double")?.({ ...message, slotId: "single.main" });
    expect(targets).toEqual(["single.main", null, "double.two", null]);
  } finally {
    await manager.destroy();
  }
});
