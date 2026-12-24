import { afterEach, expect, it, setSystemTime } from "bun:test";
import {
  localDay,
  openLocalState,
  reminderSchema,
  scheduleReminder,
  watchLocalTime,
} from "../src/index.js";
import { createTestHost, failWrites } from "./test-host.js";
import { virtualTimers } from "./virtual-timers.js";

afterEach(() => setSystemTime());

function createHost() {
  const { timers, ...clock } = virtualTimers();
  return {
    ...clock,
    ...createTestHost(["storage", "timers", "notifications"], { timers }),
  };
}

it("keeps the last saved value when a write fails, and accepts the next change", async () => {
  const { host, saved, onWrite } = createHost();
  const state = await openLocalState(host, "test", reminderSchema, {
    enabled: false,
  });
  let renders = 0;
  state.subscribe(() => renders++);
  const turnOn = () => state.update((old) => ({ ...old, enabled: true }));
  onWrite(failWrites("disk full"));
  await expect(turnOn()).rejects.toThrow("disk full");
  expect(state.get()).toEqual({ enabled: false });
  expect(saved.size).toBe(0);
  expect(renders).toBe(0);
  onWrite();
  await turnOn();
  expect(state.get()).toEqual({ enabled: true });
  expect(saved.get("state")).toEqual({ enabled: true });
  expect(renders).toBe(1);
});

it("reminds once a day at the local hour, and never after it is stopped", async () => {
  setSystemTime(new Date("2026-12-03T07:00"));
  const { host, notifications, advanceTo, pending } = createHost();
  const claimed: string[] = [];
  const stop = scheduleReminder(
    host,
    8,
    async (day) => {
      claimed.push(day);
      return `Reminder for ${day}`;
    },
    "Test",
  );
  await advanceTo("2026-12-03T07:59");
  expect(notifications).toEqual([]);
  await advanceTo("2026-12-05T07:59");
  expect(notifications.map(({ body }) => body)).toEqual([
    "Reminder for 2026-12-03",
    "Reminder for 2026-12-04",
  ]);
  stop();
  expect(pending.size).toBe(0);
  await advanceTo("2026-12-06T09:00");
  expect(claimed).toHaveLength(2);
});

it("notices a clock that was moved forward while it waited", async () => {
  setSystemTime(new Date("2026-12-03T07:00"));
  const { host, pending } = createHost();
  let reached = 0;
  const stop = watchLocalTime(host, 9, () => reached++);
  const [timer] = pending.values();
  expect(timer?.at).toBeLessThan(new Date("2026-12-03T07:30").getTime());
  setSystemTime(new Date("2026-12-03T09:05"));
  timer?.callback();
  expect(reached).toBe(1);
  stop();
});

it("keeps to local time after a clock that was ahead is corrected", async () => {
  setSystemTime(new Date("2027-02-10T10:00"));
  const { host, advanceTo, pending } = createHost();
  const reached: string[] = [];
  const stop = watchLocalTime(host, 9, () => reached.push(localDay()));
  setSystemTime(new Date("2026-12-03T07:00"));
  // The timer counts elapsed time, so it runs whatever the clock says.
  for (const timer of pending.values()) timer.at = Date.now();
  await advanceTo("2026-12-05T10:00");
  expect(reached).toEqual(["2026-12-03", "2026-12-04", "2026-12-05"]);
  stop();
});

it("does not repeat a time when the clock steps back a moment", async () => {
  setSystemTime(new Date("2026-12-03T07:00"));
  const { host, advanceTo } = createHost();
  let reached = 0;
  const stop = watchLocalTime(host, 9, () => {
    reached++;
    setSystemTime(new Date("2026-12-03T08:59:59.500"));
  });
  await advanceTo("2026-12-03T20:00");
  expect(reached).toBe(1);
  stop();
});
