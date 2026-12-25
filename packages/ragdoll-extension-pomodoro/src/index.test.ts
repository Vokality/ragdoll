import { createHostContext } from "@vokality/ragdoll-extensions";
import { afterEach, describe, expect, it, jest } from "bun:test";
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import packageJson from "../package.json" with { type: "json" };
import { createExtension } from "./index.js";
import {
  createTestHost,
  systemTimers,
} from "../../ragdoll-extensions/tests/test-host.js";
import { toolContext } from "../../ragdoll-extensions/tests/tool-context.js";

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
    const { host, published, milestones, notifications } = createTestHost(
      [
        "conversationEvents",
        "logger",
        "timers",
        "notifications",
        "dailyActivity",
      ],
      { timers: systemTimers },
    );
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
      toolContext("pomodoro"),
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
    // A break is announced but is no achievement.
    expect(milestones).toEqual([{ kind: "focus", id: expect.any(String) }]);
    expect(notifications.map(({ title }) => title)).toEqual([
      "🍅 Focus session complete",
      "🍅 Break over",
    ]);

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
  const { host, published: events } = createTestHost(
    ["logger", "timers", "conversationEvents", "lifecycle"],
    {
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
  );
  const runtime = await createExtension().activate(host, {
    instanceId: "timing",
    createdAt: Date.now(),
  });
  const run = async (name: string, args: { sessionDuration?: number } = {}) => {
    const tool = runtime.tools?.find(
      (t) => t.definition.function.name === name,
    );
    if (!tool) throw new Error(name);
    return tool.handler(args, toolContext("pomodoro"));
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

it("rejects non-number start durations and isolates throwing state channel listeners", async () => {
  const { host } = createTestHost(["conversationEvents", "logger", "timers"]);
  const runtime = await createExtension().activate(host, {
    instanceId: "pomodoro-boundary",
    createdAt: 0,
  });
  try {
    const start = runtime.tools?.find(
      (t) => t.definition.function.name === "startPomodoro",
    );
    const getState = runtime.tools?.find(
      (t) => t.definition.function.name === "getPomodoroState",
    );
    if (!start || !getState) throw new Error("Missing pomodoro tools");
    expect(getState.effect).toBe("read");
    expect(await start.validate?.({ sessionDuration: true })).toMatchObject({
      valid: false,
      retryable: true,
    });
    expect(
      await start.handler({ sessionDuration: true }, toolContext("pomodoro")),
    ).toMatchObject({
      success: false,
      retryable: true,
    });
    expect(
      await start.handler(
        { sessionDuration: "25", extra: 1 },
        toolContext("pomodoro"),
      ),
    ).toMatchObject({
      success: false,
      retryable: true,
    });

    const channel = runtime.stateChannels?.[0];
    if (!channel) throw new Error("Missing state channel");
    let throwCount = 0;
    const observed: string[] = [];
    channel.subscribe(() => {
      throwCount++;
      if (throwCount > 1) throw new Error("subscriber boom");
    });
    channel.subscribe((state) => {
      if (state && typeof state === "object" && "state" in state) {
        observed.push(String(state.state));
      }
    });
    expect(
      await start.handler({ sessionDuration: 10 }, toolContext("pomodoro")),
    ).toMatchObject({ success: true });
    expect(observed).toContain("running");
  } finally {
    await runtime.dispose?.();
  }
});
