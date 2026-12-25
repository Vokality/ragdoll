import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import {
  describeOccurrence,
  latestOccurrence,
  occurrenceAfter,
  describeSchedule,
  formatTime,
  isLate,
  scheduledAt,
  settleSchedule,
  scheduleArgsSchema,
  scheduleSchema,
  watchDeadline,
  type Schedule,
} from "../src/index.js";
import { createTestHost } from "./test-host.js";

const zone = process.env.TZ;
afterEach(() => {
  setSystemTime();
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const at = (local: string) => new Date(local).getTime();
// 2026-12-23 is a Wednesday.
const wednesday = { date: "2026-12-23", time: "09:00" };

describe("settling a schedule", () => {
  const now = at("2026-12-23T10:00");
  const words = { question: "When?", submitLabel: "Save" };
  const settle = (
    args: Parameters<typeof settleSchedule>[0],
    current?: Schedule,
    values?: Record<string, string>,
  ) => settleSchedule(args, current, values && { values }, words, now);

  it("asks only for what is missing and rejects a time that has passed", () => {
    expect(settle({ repeat: "daily" })).toMatchObject({
      status: "ask",
      request: {
        message: "When?",
        submitLabel: "Save",
        fields: {
          date: { default: "2026-12-23", min: "2026-12-23" },
          repeat: { default: "daily" },
        },
      },
    });
    expect(settle({ date: "2026-12-23", time: "09:00" }).status).toBe("passed");
    // The user can correct a time they picked themselves.
    expect(
      settle({}, undefined, {
        date: "2026-12-23",
        time: "09:00",
        repeat: "none",
      }),
    ).toMatchObject({
      status: "ask",
      request: { message: expect.stringContaining("already passed") },
    });
  });

  it("counts from now without leaving the sum to the agent", () => {
    const from = (local: string, inMinutes: number, current?: Schedule) =>
      settleSchedule({ inMinutes }, current, undefined, words, at(local));
    expect(from("2026-12-23T15:05:26", 45)).toEqual({
      status: "settled",
      schedule: { date: "2026-12-23", time: "15:50" },
    });
    // Never due at once, even just before the minute turns.
    expect(from("2026-12-23T23:59:40", 1)).toEqual({
      status: "settled",
      schedule: { date: "2026-12-24", time: "00:01" },
    });
    expect(
      from("2026-12-23T10:00", 90, { ...wednesday, repeat: "daily" }),
    ).toEqual({
      status: "settled",
      schedule: { date: "2026-12-23", time: "11:30", repeat: "daily" },
    });
    expect(settle({ inMinutes: 20, time: "18:00" })).toMatchObject({
      schedule: { time: "10:20" },
    });
    for (const inMinutes of [0, 1.5, 20_000])
      expect(scheduleArgsSchema.safeParse({ inMinutes }).success).toBe(false);
  });

  it("keeps the details a change leaves out", () => {
    const current: Schedule = { ...wednesday, repeat: "weekly" };
    expect(settle({ time: "11:00" }, current)).toEqual({
      status: "settled",
      schedule: { date: "2026-12-23", time: "11:00", repeat: "weekly" },
    });
    expect(settle({ repeat: "none", date: "2026-12-24" }, current)).toEqual({
      status: "settled",
      schedule: { date: "2026-12-24", time: "09:00" },
    });
  });

  it("labels a schedule and knows when it is late", () => {
    const daily: Schedule = { ...wednesday, repeat: "daily" };
    expect(describeSchedule(daily, now)).toBe(
      `Today at ${formatTime("09:00")} · Daily`,
    );
    expect(describeSchedule(wednesday, now, "Due")).toBe(
      `Due today at ${formatTime("09:00")}`,
    );
    expect(formatTime("09:00")).toContain("9:00");
    expect(isLate(wednesday, at("2026-12-23T09:05"))).toBe(false);
    expect(isLate(wednesday, at("2026-12-23T09:06"))).toBe(true);
  });
});

describe("occurrences", () => {
  it("accepts only real local dates and 24-hour times", () => {
    expect(scheduleSchema.safeParse(wednesday).success).toBe(true);
    for (const wrong of [
      { ...wednesday, date: "2026-02-30" },
      { ...wednesday, time: "9:00" },
      { ...wednesday, time: "24:00" },
      { ...wednesday, time: "09:00:30" },
      { ...wednesday, repeat: "hourly" },
    ])
      expect(scheduleSchema.safeParse(wrong).success).toBe(false);
  });

  it("finds the next occurrence of each kind of repeat", () => {
    const after = at("2026-12-25T09:00");
    const next = (repeat?: Schedule["repeat"]) =>
      occurrenceAfter({ ...wednesday, repeat }, after)?.date;
    expect(next()).toBeUndefined();
    expect(next("daily")).toBe("2026-12-26");
    expect(next("weekdays")).toBe("2026-12-28");
    expect(next("weekly")).toBe("2026-12-30");
    expect(occurrenceAfter(wednesday, at("2026-12-23T08:59"))).toBe(wednesday);
  });

  it("collapses missed repeats into the most recent one", () => {
    const latest = (repeat: Schedule["repeat"], now: string) =>
      latestOccurrence({ ...wednesday, repeat }, at(now))?.date;
    expect(latest("daily", "2026-12-23T08:59")).toBeUndefined();
    expect(latest("daily", "2027-01-05T08:00")).toBe("2027-01-04");
    expect(latest("weekdays", "2026-12-27T12:00")).toBe("2026-12-25");
    expect(latest("weekly", "2027-01-05T12:00")).toBe("2026-12-30");
  });

  it("keeps the local time across daylight saving and time zone changes", () => {
    process.env.TZ = "America/New_York";
    const daily: Schedule = {
      date: "2027-03-13",
      time: "09:00",
      repeat: "daily",
    };
    const next = occurrenceAfter(daily, scheduledAt(daily));
    if (!next) throw new Error("Missing occurrence");
    expect(next.date).toBe("2027-03-14");
    expect(scheduledAt(next) - scheduledAt(daily)).toBe(23 * 3_600_000);
    // 2:30 does not exist on this day.
    const skipped = {
      date: "2027-03-14",
      time: "02:30",
      repeat: "daily",
    } as const;
    expect(new Date(scheduledAt(skipped)).getHours()).toBe(3);
    expect(occurrenceAfter(skipped, scheduledAt(skipped))?.date).toBe(
      "2027-03-15",
    );
    const inNewYork = scheduledAt(daily);
    process.env.TZ = "Europe/Amsterdam";
    expect(new Date(scheduledAt(daily)).getHours()).toBe(9);
    expect(scheduledAt(daily)).toBe(inNewYork - 6 * 3_600_000);
  });

  it("describes an occurrence relative to today", () => {
    const now = at("2026-12-23T12:00");
    const describeOn = (date: string) =>
      describeOccurrence({ date, time: "15:00" }, now);
    expect(describeOn("2026-12-22")).toStartWith("yesterday at ");
    expect(describeOn("2026-12-23")).toStartWith("today at ");
    expect(describeOn("2026-12-24")).toStartWith("tomorrow at ");
    expect(describeOn("2026-12-29")).toStartWith(
      `${new Date("2026-12-29T12:00").toLocaleDateString(undefined, { weekday: "long" })} at `,
    );
    expect(describeOn("2027-01-08")).toContain("2027");
  });
});

describe("watching a deadline", () => {
  function setup(deadline: number, claim: () => Promise<void>) {
    const timers = new Map<symbol, { callback: () => void; delay: number }>();
    const state = { deadline: deadline as number | undefined };
    const { host, context, errors } = createTestHost(
      ["timers", "logger", "lifecycle"],
      {
        timers: {
          setTimeout: (callback, delay) => {
            const handle = Symbol("timer");
            timers.set(handle, { callback, delay });
            return handle;
          },
          clearTimeout: (handle) => {
            if (typeof handle === "symbol") timers.delete(handle);
          },
          setInterval: () => undefined,
          clearInterval() {},
        },
      },
    );
    const watch = watchDeadline(host, { next: () => state.deadline, claim });
    const only = () => {
      expect(timers.size).toBe(1);
      const [[handle, timer] = []] = timers;
      if (!handle || !timer) throw new Error("No timer");
      return {
        delay: timer.delay,
        fire: async () => {
          timers.delete(handle);
          timer.callback();
          await Bun.sleep(0);
        },
      };
    };
    const wake = () =>
      context.update({ lifecycle: { phase: "running", wakeSequence: 1 } });
    return { watch, only, timers, errors, state, wake };
  }

  it("splits long waits, then claims once and stops when nothing is left", async () => {
    setSystemTime(at("2026-12-23T09:00"));
    let claims = 0;
    const test = setup(at("2027-12-23T09:00"), async () => {
      claims++;
      test.state.deadline = undefined;
    });
    expect(test.only().delay).toBe(15 * 60_000);
    await test.only().fire();
    expect(claims).toBe(0);
    setSystemTime(at("2027-12-23T08:59:30"));
    await test.only().fire();
    expect(test.only().delay).toBe(30_000);
    setSystemTime(at("2027-12-23T09:00"));
    await test.only().fire();
    expect(claims).toBe(1);
    expect(test.timers.size).toBe(0);
  });

  it("checks on wake and ignores wakes after it stops", async () => {
    setSystemTime(at("2026-12-23T09:00"));
    let claims = 0;
    const test = setup(at("2026-12-23T10:00"), async () => {
      claims++;
      test.state.deadline = undefined;
    });
    setSystemTime(at("2026-12-23T18:00"));
    test.wake();
    await Bun.sleep(0);
    expect(claims).toBe(1);
    test.state.deadline = at("2026-12-23T19:00");
    test.watch.refresh();
    test.watch.stop();
    expect(test.timers.size).toBe(0);
    test.watch.refresh();
    expect(test.timers.size).toBe(0);
  });

  it("waits a minute before trying a failed claim again", async () => {
    setSystemTime(at("2026-12-23T09:00"));
    let claims = 0;
    const test = setup(at("2026-12-23T08:00"), async () => {
      if (++claims === 1) throw new Error("disk full");
      test.state.deadline = undefined;
    });
    await Bun.sleep(0);
    expect(test.errors).toHaveLength(1);
    expect(test.only().delay).toBe(60_000);
    await test.only().fire();
    expect(claims).toBe(2);
    expect(test.timers.size).toBe(0);
  });

  it("ignores non-finite timestamps and deadlines safely without looping", () => {
    const daily: Schedule = { ...wednesday, repeat: "daily" };
    expect(occurrenceAfter(daily, Number.NaN)).toBeUndefined();
    expect(occurrenceAfter(daily, Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(latestOccurrence(daily, Number.NaN)).toBeUndefined();
    expect(latestOccurrence(daily, Number.NEGATIVE_INFINITY)).toBeUndefined();
    const test = setup(Number.NaN, async () => undefined);
    expect(test.timers.size).toBe(0);
    test.watch.stop();
  });
});
