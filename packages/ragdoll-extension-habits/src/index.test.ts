import { afterEach, expect, it, setSystemTime } from "bun:test";
import { companionHost } from "../../ragdoll-extensions/tests/companion-host.js";
import { virtualTimers } from "../../ragdoll-extensions/tests/virtual-timers.js";
import { createExtension, progress } from "./index.js";

afterEach(() => setSystemTime());

it("starts a new day at midnight and reminds at 9 only while a habit is left", async () => {
  setSystemTime(new Date("2026-12-03T10:00"));
  const clock = virtualTimers();
  const host = companionHost({}, clock.timers);
  const { panel, stop } = await host.start(createExtension());
  await panel().onSubmit?.("Read");
  await panel()
    .actions?.find((a) => a.id === "reminder")
    ?.onClick();
  await panel().items?.[0]?.onToggle?.();
  expect(panel().status?.label).toBe("1 of 1 today");
  await clock.advanceTo("2026-12-04T00:01");
  expect(panel().status?.label).toBe("0 of 1 today");
  await clock.advanceTo("2026-12-04T09:01");
  expect(host.notifications).toMatchObject([{ title: "Habit companion" }]);
  await clock.advanceTo("2026-12-05T08:00");
  await panel().items?.[0]?.onToggle?.();
  await clock.advanceTo("2026-12-05T09:01");
  expect(host.notifications).toHaveLength(1);
  await stop?.();
  expect(clock.pending.size).toBe(0);
});

it("skips unscheduled weekends, preserves the streak until the day ends and counts the last seven days", () => {
  const habit = {
    id: crypto.randomUUID(),
    name: "Read",
    schedule: "weekdays" as const,
    started: "2026-12-03",
    days: ["2026-12-03", "2026-12-04"],
  };
  expect(progress(habit, new Date(2026, 11, 7))).toMatchObject({
    streak: 2,
    checked: false,
    week: 2,
  });
  expect(progress(habit, new Date(2026, 11, 8)).streak).toBe(0);
  expect(progress(habit, new Date(2026, 11, 6)).due).toBe(false);
});
it("rejects duplicate and oversized entries without losing the saved habit", async () => {
  const host = companionHost();
  const { panel, stop } = await host.start(createExtension());
  await panel().onSubmit?.("  Walk  ");
  await expect(panel().onSubmit?.("walk")).rejects.toThrow("already");
  await expect(panel().onSubmit?.("x".repeat(73))).rejects.toThrow();
  expect(panel().items?.map((item) => item.label)).toEqual(["Walk"]);
  await stop?.();
  expect(host.scheduled.size).toBe(0);
});

it("keeps the schedule when removal is cancelled and rejects a stale delete", async () => {
  const host = companionHost();
  const { panel, stop } = await host.start(createExtension());
  await panel().onSubmit?.("Read");
  await panel().items?.[0]?.onClick?.();
  await panel()
    .items?.find((i) => i.label === "Weekdays")
    ?.onClick?.();
  await panel()
    .actions?.find((a) => a.label === "Remove")
    ?.onClick();
  const stale = panel().actions?.find((a) => a.label === "Delete");
  await panel()
    .actions?.find((a) => a.label === "Keep habit")
    ?.onClick();
  await expect(stale?.onClick()).rejects.toThrow();
  expect(panel().items?.find((i) => i.label === "Weekdays")?.actionLabel).toBe(
    "Selected",
  );
  await stop?.();
});

it("opens another habit normally after the one being removed is deleted from chat", async () => {
  const host = companionHost();
  const { panel, runTool, stop } = await host.start(createExtension());
  await panel().onSubmit?.("Stretch");
  await panel().onSubmit?.("Read");
  const stretch = panel().items?.[0];
  await stretch?.onClick?.();
  await panel()
    .actions?.find((a) => a.label === "Remove")
    ?.onClick();
  expect(panel().title).toBe("Remove habit?");
  await runTool("remove_habit", { id: stretch?.id });
  await panel().items?.[0]?.onClick?.();
  expect(panel()).toMatchObject({
    title: "Habit schedule",
    status: { label: "Read" },
  });
  await stop?.();
});

it("renames, reschedules and removes a habit from chat", async () => {
  const host = companionHost();
  const { panel, runTool, stop } = await host.start(createExtension());
  await panel().onSubmit?.("Stretch");
  await panel().onSubmit?.("Read");
  const [stretch, read] = panel().items ?? [];
  await runTool("check_habit", { id: stretch?.id, done: true });

  const renamed = await runTool("update_habit", {
    id: stretch?.id,
    name: "Morning stretch",
  });
  expect(renamed.data).toMatchObject({
    habits: [{ name: "Morning stretch", streak: 1, schedule: "daily" }, {}],
  });
  await runTool("update_habit", { id: read?.id, schedule: "weekdays" });
  expect(panel().items?.[1]?.sublabel).toStartWith("weekdays");
  expect(
    await runTool("update_habit", { id: read?.id, name: "morning STRETCH" }),
  ).toMatchObject({ success: false, error: "You already have this habit." });

  await runTool("remove_habit", { id: read?.id });
  expect(panel().items?.map(({ label }) => label)).toEqual(["Morning stretch"]);
  await stop?.();
});
