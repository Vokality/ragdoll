import { afterEach, expect, it, setSystemTime } from "bun:test";
import {
  createRegistry,
  formatTime,
  type ToolCallOptions,
} from "@vokality/ragdoll-extensions";
import {
  dispatchSlotAction,
  hydrateSlotState,
  serializeSlotState,
  slotActionRequestSchema,
  type ListPanelSection,
} from "@vokality/ragdoll-extensions/slots";
import {
  createTestHost,
  failWrites,
} from "../../ragdoll-extensions/tests/test-host.js";
import { virtualTimers } from "../../ragdoll-extensions/tests/virtual-timers.js";
import { createExtension } from "./index.js";
import { taskStateSchema } from "./task-state-schema.js";

afterEach(() => setSystemTime());

function createHost() {
  let wakes = 0;
  const { timers, pending, advanceTo } = virtualTimers();
  const { host, context, saved, onWrite, ...recorded } = createTestHost(
    [
      "storage",
      "logger",
      "timers",
      "lifecycle",
      "notifications",
      "dailyActivity",
    ],
    { timers },
  );
  const settle = () => Bun.sleep(1);
  async function start() {
    const registry = createRegistry({
      now: Date.now,
      onListenerError: (error) => {
        throw error;
      },
    });
    await registry.register(createExtension(), { host });
    await settle();
    const state = registry.getSlot("tasks.main")?.slot.state;
    if (!state) throw new Error("Missing card");
    const panel = () =>
      hydrateSlotState(
        structuredClone(serializeSlotState(state.getState())),
        (request) =>
          dispatchSlotAction(
            state.getState(),
            slotActionRequestSchema.parse(request),
          ),
      ).panel;
    const sections = (): ListPanelSection[] => {
      const current = panel();
      if (current.type !== "list") throw new Error("Expected the task list");
      return current.sections ?? [];
    };
    return {
      registry,
      panel,
      sections,
      badge: () => state.getState().badge,
      form: () => {
        const current = panel();
        if (current.type !== "form") throw new Error("Expected the reminder");
        return current;
      },
      row: (text: string) => {
        for (const { id, items } of sections()) {
          const item = items.find(({ label }) => label === text);
          if (item) return { section: id, ...item };
        }
        throw new Error(`Missing ${text}`);
      },
      run: async (
        name: string,
        args: Record<string, unknown>,
        options?: ToolCallOptions,
      ) => registry.executeTool(name, args, options),
      tasks: () => taskStateSchema.parse(saved.get("state")).tasks,
    };
  }
  return {
    ...recorded,
    start,
    advanceTo,
    pending,
    onWrite,
    /** Timers do not run while the device sleeps. */
    wakeAt: async (local: string) => {
      setSystemTime(new Date(local));
      context.update({
        lifecycle: { phase: "running", wakeSequence: ++wakes },
      });
      await settle();
    },
  };
}

// A Wednesday.
const morning = () => setSystemTime(new Date("2026-12-23T09:00"));

it("notifies once at the chosen time and keeps the task due until it is finished", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  const added = await app.run("addTask", {
    text: "Call the dentist",
    reminder: { time: "15:00" },
  });
  expect(added).toMatchObject({
    success: true,
    data: {
      reminder: {
        schedule: { date: "2026-12-23", time: "15:00" },
        state: "scheduled",
      },
    },
  });
  expect(app.row("Call the dentist")).toMatchObject({
    section: "active",
    sublabel: `Today at ${formatTime("15:00")}`,
  });
  await host.advanceTo("2026-12-23T14:59");
  expect(host.notifications).toEqual([]);
  // The notification opens the card, so it can't stay on another task's form.
  await app.row("Call the dentist").onClick?.();
  await host.advanceTo("2026-12-23T18:00");
  expect(host.notifications).toEqual([
    {
      title: "Call the dentist",
      body: `Due today at ${formatTime("15:00")}`,
      slotId: "tasks.main",
    },
  ]);
  expect(app.row("Call the dentist")).toMatchObject({
    section: "due",
    status: "warning",
  });
  expect(host.summary()?.detail).toStartWith("1 open · Call the dentist · Due");
  await app.row("Call the dentist").onToggle?.();
  expect(app.row("Call the dentist").section).toBe("completed");
  expect(host.summary()).toBeNull();
  await host.advanceTo("2026-12-26T09:00");
  expect(host.notifications).toHaveLength(1);
  await app.registry.destroy();
  expect(host.pending.size).toBe(0);
});

it("uses tomorrow when today's time has passed and rejects a date that has", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  expect(
    await app.run("addTask", { text: "Run", reminder: { time: "08:00" } }),
  ).toMatchObject({ data: { reminder: { schedule: { date: "2026-12-24" } } } });
  expect(
    await app.run("addTask", {
      text: "Too late",
      reminder: { date: "2026-12-22", time: "08:00" },
    }),
  ).toMatchObject({ success: false, retryable: true });
  expect(app.tasks().map((task) => task.text)).toEqual(["Run"]);
  await app.registry.destroy();
});

it("saves the task before asking for a time, and asks again if the answer has passed", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  // Skipping the question, or ignoring it, leaves the task in place.
  expect(
    await app.run("addTask", { text: "Call Sam", reminder: {} }),
  ).toMatchObject({
    success: true,
    data: {
      text: "Call Sam",
      nextStep: expect.stringContaining("setTaskReminder"),
    },
  });
  const [saved] = app.tasks();
  expect(saved).toMatchObject({ text: "Call Sam", status: "todo" });
  expect(saved?.reminder).toBeUndefined();
  const args = { taskId: saved?.id, date: "2026-12-24" };
  const question = await app.run("setTaskReminder", args);
  expect(question).toMatchObject({
    success: false,
    inputRequired: {
      message: "When should I remind you about “Call Sam”?",
      fields: {
        date: { type: "date", default: "2026-12-24", min: "2026-12-23" },
        time: { type: "time", required: true },
      },
    },
  });
  const answer = (values: Record<string, string>) =>
    app.run("setTaskReminder", args, { input: { values } });
  expect(
    await answer({ date: "2026-12-23", time: "08:00", repeat: "none" }),
  ).toMatchObject({
    inputRequired: {
      message: expect.stringContaining("already passed"),
      fields: { time: { default: "08:00" } },
    },
  });
  expect(saved).toBeDefined();
  expect(app.tasks()).toEqual([saved!]);
  expect(
    await answer({ date: "2026-12-25", time: "10:30", repeat: "weekly" }),
  ).toMatchObject({
    success: true,
    data: {
      reminder: {
        schedule: { date: "2026-12-25", time: "10:30", repeat: "weekly" },
      },
    },
  });
  expect(app.tasks()).toHaveLength(1);
  await app.registry.destroy();
});

it("marks what came due while closed as missed, with one notification", async () => {
  morning();
  const host = createHost();
  const first = await host.start();
  for (const [text, time] of [
    ["Water plants", "10:00"],
    ["Post letter", "11:00"],
  ])
    await first.run("addTask", { text, reminder: { time } });
  await first.run("addTask", {
    text: "Stretch",
    reminder: { time: "12:00", repeat: "daily" },
  });
  await first.registry.destroy();
  setSystemTime(new Date("2026-12-26T13:00"));
  const second = await host.start();
  expect(host.notifications).toEqual([
    {
      title: "3 missed reminders",
      body: "Water plants, Post letter, Stretch",
      slotId: "tasks.main",
    },
  ]);
  expect(second.sections()[0]).toMatchObject({
    id: "due",
    items: [
      { label: "Water plants" },
      { label: "Post letter" },
      {
        label: "Stretch",
        sublabel: `Missed today at ${formatTime("12:00")} · Daily`,
      },
    ],
  });
  await second.registry.destroy();
  const third = await host.start();
  expect(host.notifications).toHaveLength(1);
  await third.registry.destroy();
});

it("catches up after sleep and announces each occurrence of an unfinished repeat", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  await app.run("addTask", {
    text: "Stand-up",
    reminder: { time: "09:30", repeat: "weekdays" },
  });
  await host.wakeAt("2026-12-23T09:32");
  await host.wakeAt("2026-12-23T12:00");
  expect(host.notifications.map(({ body }) => body)).toEqual([
    expect.stringMatching(/^Due today/),
  ]);
  await host.advanceTo("2026-12-28T10:00");
  // Thursday, Friday and Monday, but not the weekend.
  expect(host.notifications).toHaveLength(4);
  await host.wakeAt("2026-12-29T11:00");
  expect(host.notifications.at(-1)?.body).toStartWith("Missed today");
  await app.registry.destroy();
});

it("moves a finished repeat to its next day and counts each finish once", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  await app.run("addTask", {
    text: "Vitamins",
    reminder: { time: "10:00", repeat: "daily" },
  });
  const [task] = app.tasks();
  if (!task) throw new Error("Missing task");
  await app.run("setActiveTask", { taskId: task.id });
  await host.advanceTo("2026-12-23T10:05");
  expect(app.badge()).toBe(1);
  await app.row("Vitamins").onToggle?.();
  expect(app.tasks()[0]).toMatchObject({
    status: "todo",
    reminder: {
      schedule: { date: "2026-12-24", time: "10:00", repeat: "daily" },
      state: "scheduled",
    },
  });
  expect((await app.run("listTasks", {})).data).toMatchObject({
    activeTaskId: null,
  });
  // Nothing is left to do today, so a second tick can't skip tomorrow.
  expect(app.badge()).toBeNull();
  expect(app.row("Vitamins")).toMatchObject({
    section: "later",
    sublabel: `Tomorrow at ${formatTime("10:00")} · Daily`,
  });
  expect(app.row("Vitamins").onToggle).toBeUndefined();
  await host.advanceTo("2026-12-24T00:01");
  expect(app.row("Vitamins")).toMatchObject({
    section: "active",
    sublabel: expect.stringMatching(/^Today/),
  });
  await app.row("Vitamins").onToggle?.();
  expect(host.milestones.map(({ id }) => id)).toEqual([
    `${task.id}:2026-12-23`,
    `${task.id}:2026-12-24`,
  ]);
  await app.registry.destroy();
});

it("does not notify again when a finished task is reopened after its time", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  await app.run("addTask", { text: "Bins", reminder: { time: "10:00" } });
  await app.row("Bins").onToggle?.();
  await host.advanceTo("2026-12-23T11:00");
  await app.row("Bins").onToggle?.();
  await host.advanceTo("2026-12-23T12:00");
  expect(app.row("Bins").section).toBe("due");
  expect(host.notifications).toEqual([]);
  await app.registry.destroy();
});

it("sets, changes and turns off a reminder on the card", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  await app.run("addTask", { text: "Pack bags" });
  await app.row("Pack bags").onClick?.();
  expect(app.form()).toMatchObject({
    title: "Reminder",
    message: "Pack bags",
    fields: { date: { default: "2026-12-23" }, repeat: { default: "none" } },
  });
  await expect(
    app
      .form()
      .onSubmit?.({ date: "2026-12-23", time: "08:00", repeat: "none" }),
  ).rejects.toThrow("already passed");
  await app
    .form()
    .onSubmit?.({ date: "2026-12-24", time: "08:00", repeat: "none" });
  expect(app.row("Pack bags").sublabel).toBe(
    `Tomorrow at ${formatTime("08:00")}`,
  );

  await app.row("Pack bags").onClick?.();
  expect(app.form().fields).toMatchObject({
    date: { default: "2026-12-24" },
    time: { default: "08:00" },
  });
  const action = (label: string) =>
    app.form().actions?.find((candidate) => candidate.label === label);
  await action("Turn off")?.onClick();
  expect(app.tasks()[0]?.reminder).toBeUndefined();

  await app.row("Pack bags").onClick?.();
  expect(action("Turn off")).toBeUndefined();
  await action("Start task")?.onClick();
  expect(app.row("Pack bags").status).toBe("active");
  await app.row("Pack bags").onClick?.();
  expect(action("Start task")).toBeUndefined();
  await action("Back")?.onClick();
  expect(app.panel().type).toBe("list");
  await app.registry.destroy();
});

it("keeps the details a change leaves out and stops when asked", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  await app.run("addTask", {
    text: "Review",
    reminder: { date: "2026-12-25", time: "10:00", repeat: "weekly" },
  });
  const taskId = app.tasks()[0]?.id;
  const schedule = () => app.tasks()[0]?.reminder?.schedule;
  await app.run("setTaskReminder", { taskId, time: "16:00" });
  expect(schedule()).toEqual({
    date: "2026-12-25",
    time: "16:00",
    repeat: "weekly",
  });
  await app.run("setTaskReminder", {
    taskId,
    date: "2026-12-28",
    repeat: "none",
  });
  expect(schedule()).toEqual({ date: "2026-12-28", time: "16:00" });
  expect((await app.run("removeTaskReminder", { taskId })).success).toBe(true);
  await host.advanceTo("2026-12-29T09:00");
  expect(host.notifications).toEqual([]);
  await app.run("updateTaskStatus", { taskId, status: "done" });
  for (const name of ["setTaskReminder", "removeTaskReminder"])
    expect(await app.run(name, { taskId, time: "10:00" })).toMatchObject({
      success: false,
    });
  await app.registry.destroy();
});

it("rejects malformed reminders before anything is saved", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  for (const reminder of [
    "3 pm",
    { time: "3 pm" },
    { date: "tomorrow", time: "15:00" },
    { time: "15:00", repeat: "hourly" },
    { time: "15:00", at: "noon" },
  ])
    expect((await app.run("addTask", { text: "Bad", reminder })).success).toBe(
      false,
    );
  expect(app.sections()).toEqual([]);
  await app.registry.destroy();
});

it("announces nothing until the change is saved, then tries again", async () => {
  morning();
  const host = createHost();
  const app = await host.start();
  await app.run("addTask", { text: "Tea", reminder: { time: "10:00" } });
  host.onWrite(failWrites("disk full"));
  await host.advanceTo("2026-12-23T10:00:30");
  expect(host.notifications).toEqual([]);
  expect(host.errors).toHaveLength(1);
  expect(app.row("Tea").section).toBe("active");
  host.onWrite();
  await host.advanceTo("2026-12-23T10:02");
  expect(host.notifications).toHaveLength(1);
  await app.registry.destroy();
});
