import { createHostContext } from "@vokality/ragdoll-extensions";
import { afterEach, describe, expect, it, jest } from "bun:test";
import type {
  ConversationEventInput,
  ExtensionHostEnvironment,
} from "@vokality/ragdoll-extensions";
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import packageJson from "../package.json" with { type: "json" };
import { createExtension } from "./index.js";

afterEach(() => {
  jest.useRealTimers();
});

describe("Pomodoro conversation events", () => {
  it("publishes a self-contained manifest with notifications optional", () => {
    const descriptor = createExtensionPackageDescriptor(
      parseExtensionPackageJson(JSON.stringify(packageJson)),
    );

    expect(descriptor?.requiredCapabilities).toEqual([
      "conversationEvents",
      "logger",
      "timers",
    ]);
    expect(createExtension().manifest.requiredCapabilities).toEqual([
      "conversationEvents",
      "logger",
      "timers",
    ]);
    expect(descriptor?.optionalCapabilities).toEqual([
      "notifications",
      "lifecycle",
      "dailyActivity",
    ]);
    expect(createExtension().manifest.optionalCapabilities).toEqual([
      "notifications",
      "lifecycle",
      "dailyActivity",
    ]);
  });

  it("publishes focus and break completion as start-turn events", async () => {
    jest.useFakeTimers({ now: 1_000 });
    const published: ConversationEventInput[] = [];
    const host: ExtensionHostEnvironment = {
      capabilities: new Set(["conversationEvents", "logger", "timers"]),
      conversationEvents: {
        publish: async (event) => {
          published.push(event);
          return { eventId: `event-${published.length}` };
        },
      },
      logger: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      timers: {
        setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
        clearTimeout: (handle) =>
          clearTimeout(handle as ReturnType<typeof setTimeout>),
        setInterval: (callback, intervalMs) =>
          setInterval(callback, intervalMs),
        clearInterval: (handle) =>
          clearInterval(handle as ReturnType<typeof setInterval>),
      },
    };
    const extension = createExtension();
    const runtime = await extension.activate(host, {
      instanceId: "pomodoro-test",
      createdAt: Date.now(),
    });
    const start = runtime.tools?.find(
      (tool) => tool.definition.function.name === "startPomodoro",
    );
    if (!start) throw new Error("startPomodoro tool was not registered");

    for (const sessionDuration of [0, 2.5, 181, "soon"])
      expect(start.validate?.({ sessionDuration })).toMatchObject({
        valid: false,
        error: "Use whole minutes: 1–180 for a session and 1–60 for a break.",
      });
    expect(start.validate?.({ sessionDuration: 25 })).toEqual({ valid: true });
    await start.handler(
      { sessionDuration: 25, breakDuration: 5 },
      { extensionId: "pomodoro" },
    );
    jest.advanceTimersByTime(25 * 60 * 1_000);
    await Promise.resolve();
    jest.advanceTimersByTime(5 * 60 * 1_000);
    await Promise.resolve();

    expect(published).toHaveLength(2);
    expect(published[0]).toMatchObject({
      type: "timer.completed",
      payload: { completedPhase: "focus", nextPhase: "break" },
      turnPolicy: "start-turn",
    });
    expect(published[1]).toMatchObject({
      type: "timer.completed",
      payload: { completedPhase: "break", nextPhase: "focus" },
      turnPolicy: "start-turn",
    });
    expect(published[0]?.deduplicationKey).not.toBe(
      published[1]?.deduplicationKey,
    );

    await runtime.dispose?.();
  });
});

it("preserves pauses and reconciles delayed ticks and wake without duplicate events", async () => {
  jest.useFakeTimers({ now: 1000 });
  let tick = () => {};
  const { signals, update } = createHostContext(console.error);
  const resume = () =>
    update({
      lifecycle: {
        phase: "running",
        wakeSequence: signals.lifecycle.getSnapshot().wakeSequence + 1,
      },
    });
  let detached = false;
  const events: ConversationEventInput[] = [];
  const runtime = await createExtension().activate(
    {
      capabilities: new Set([
        "logger",
        "timers",
        "conversationEvents",
        "lifecycle",
      ]),
      logger: console,
      conversationEvents: {
        publish: async (e) => {
          events.push(e);
          return { eventId: String(events.length) };
        },
      },
      timers: {
        setInterval: (cb) => {
          tick = cb;
          return 1;
        },
        clearInterval() {},
        setTimeout: () => {
          throw new Error("unexpected timeout");
        },
        clearTimeout() {},
        onResume: () => {
          throw new Error("Wake subscribed twice");
        },
      },
      lifecycle: {
        getSnapshot: signals.lifecycle.getSnapshot,
        subscribe: (listener) => {
          const stop = signals.lifecycle.subscribe(listener);
          return () => {
            detached = true;
            stop();
          };
        },
      },
    },
    { instanceId: "timing", createdAt: Date.now() },
  );
  const run = async (name: string, args: { sessionDuration?: number } = {}) => {
    const tool = runtime.tools?.find(
      (t) => t.definition.function.name === name,
    );
    if (!tool) throw new Error(name);
    return tool.handler(args, { extensionId: "pomodoro" });
  };
  try {
    await run("startPomodoro", { sessionDuration: 5 });
    jest.advanceTimersByTime(10000);
    await run("pausePomodoro");
    jest.advanceTimersByTime(60000);
    resume();
    expect((await run("getPomodoroState")).data).toMatchObject({
      state: "paused",
      remainingTime: 290,
    });
    await run("startPomodoro");
    expect((await run("startPomodoro", { sessionDuration: 60 })).success).toBe(
      false,
    );
    jest.advanceTimersByTime(291000);
    tick();
    expect((await run("getPomodoroState")).data).toMatchObject({
      state: "running",
      isBreak: true,
      remainingTime: 299,
    });
    jest.advanceTimersByTime(300000);
    resume();
    tick();
    expect((await run("getPomodoroState")).data).toMatchObject({
      state: "idle",
      sessionsCompleted: 1,
    });
    expect(events.map((e) => e.payload.completedPhase)).toEqual([
      "focus",
      "break",
    ]);
    await run("startPomodoro");
    jest.advanceTimersByTime(601000);
    resume();
    expect(events).toHaveLength(4);
    expect(events.slice(-2).map((e) => e.turnPolicy)).toEqual([
      "record-only",
      "start-turn",
    ]);
    expect((await run("getPomodoroState")).data).toMatchObject({
      state: "idle",
      sessionsCompleted: 2,
    });
  } finally {
    await runtime.dispose?.();
  }
  expect(detached).toBe(true);
});
