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

it("supports custom weekday schedules from chat, preserves streaks across rest days, and normalizes presets", async () => {
  setSystemTime(new Date("2026-12-07T10:00")); // Monday
  const host = companionHost();
  const { panel, runTool, stop } = await host.start(createExtension());

  const created = await runTool("add_habit", {
    name: "Gym",
    schedule: ["friday", "monday", "wednesday", "monday"],
  });
  expect(created).toMatchObject({
    success: true,
    data: {
      name: "Gym",
      schedule: ["monday", "wednesday", "friday"],
      due: true,
      checked: false,
    },
  });
  const gymId = (created.data as { id: string }).id;
  expect(panel().items?.[0]?.sublabel).toBe(
    "Mon, Wed, Fri · Ready today · 0 in 7 days",
  );
  await runTool("check_habit", { id: gymId, done: true });

  // Tuesday is a rest day: not due, check_habit rejects, streak preserved.
  setSystemTime(new Date("2026-12-08T10:00"));
  expect(await runTool("check_habit", { id: gymId, done: true })).toMatchObject(
    { success: false, error: "This habit isn’t scheduled today." },
  );
  expect(await runTool("list_habits", {})).toMatchObject({
    success: true,
    data: {
      label: "No habits due today",
      habits: [
        {
          id: gymId,
          schedule: ["monday", "wednesday", "friday"],
          due: false,
          streak: 1,
          week: 1,
        },
      ],
    },
  });

  // Preset normalization via update_habit and add_habit.
  await runTool("update_habit", {
    id: gymId,
    schedule: ["sunday", "saturday"],
  });
  expect(panel().items?.[0]?.sublabel).toStartWith("weekends");

  const daily = await runTool("add_habit", {
    name: "Hydrate",
    schedule: [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ],
  });
  expect(daily).toMatchObject({
    success: true,
    data: { schedule: "daily" },
  });

  const weekdays = await runTool("add_habit", {
    name: "Standup",
    schedule: ["friday", "thursday", "wednesday", "tuesday", "monday"],
  });
  expect(weekdays).toMatchObject({
    success: true,
    data: { schedule: "weekdays" },
  });

  // Invalid schedules are rejected with retryable errors.
  expect(
    await runTool("add_habit", { name: "Empty", schedule: [] }),
  ).toMatchObject({ success: false, retryable: true });
  expect(
    await runTool("add_habit", { name: "Typo", schedule: ["funday"] }),
  ).toMatchObject({ success: false, retryable: true });

  await stop?.();
});

it("computes streaks and 7-day counts accurately for custom weekday habits", () => {
  const gym = {
    id: crypto.randomUUID(),
    name: "Gym",
    schedule: ["monday", "wednesday", "friday"] as (
      "monday" | "wednesday" | "friday"
    )[],
    started: "2026-12-07",
    days: ["2026-12-07", "2026-12-09", "2026-12-11"],
  };
  // Next Monday (Dec 14) before check-in: streak of 3 preserved, 2 check-ins in last 7 days (Dec 8..14).
  expect(progress(gym, new Date(2026, 11, 14))).toMatchObject({
    due: true,
    checked: false,
    streak: 3,
    week: 2,
  });
  // Tuesday (Dec 15) after missing Monday (Dec 14): streak resets to 0.
  expect(progress(gym, new Date(2026, 11, 15))).toMatchObject({
    due: false,
    checked: false,
    streak: 0,
    week: 2,
  });
  // Saturday (Dec 12) rest day: all 3 check-ins in last 7 days, streak 3.
  expect(progress(gym, new Date(2026, 11, 12))).toMatchObject({
    due: false,
    checked: false,
    streak: 3,
    week: 3,
  });
});

it("edits specific days from the card form, rejects empty days, and persists across restarts", async () => {
  setSystemTime(new Date("2026-12-07T10:00")); // Monday
  const host = companionHost();
  const first = await host.start(createExtension());
  await first.panel().onSubmit?.("Gym");
  await first.panel().items?.[0]?.onClick?.();
  await first
    .panel()
    .actions?.find((a) => a.label === "Pick days")
    ?.onClick();

  const form = first.formPanel();
  expect(form.title).toBe("Habit days");
  expect(form.status?.label).toBe("Gym");
  expect(Object.keys(form.fields)).toEqual([
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
  ]);
  await expect(
    form.onSubmit?.({
      monday: false,
      tuesday: false,
      wednesday: false,
      thursday: false,
      friday: false,
      saturday: false,
      sunday: false,
    }),
  ).rejects.toThrow("Choose at least one day.");

  await form.onSubmit?.({
    monday: true,
    tuesday: false,
    wednesday: true,
    thursday: false,
    friday: true,
    saturday: false,
    sunday: false,
  });
  expect(first.panel().title).toBe("Habit companion");
  expect(first.panel().items?.[0]?.sublabel).toStartWith("Mon, Wed, Fri");

  // Reopening schedule highlights Specific days with the chosen days.
  await first.panel().items?.[0]?.onClick?.();
  expect(
    first.panel().items?.find((i) => i.label === "Specific days"),
  ).toMatchObject({
    sublabel: "Mon, Wed, Fri",
    status: "success",
    actionLabel: "Edit days",
  });
  // Back from Habit days returns to Habit schedule.
  await first
    .panel()
    .items?.find((i) => i.label === "Specific days")
    ?.onClick?.();
  const staleSubmit = first.formPanel().onSubmit;
  await first
    .formPanel()
    .actions?.find((a) => a.label === "Back")
    ?.onClick();
  expect(first.panel().title).toBe("Habit schedule");
  await expect(
    staleSubmit?.({
      monday: true,
      tuesday: false,
      wednesday: false,
      thursday: false,
      friday: false,
      saturday: false,
      sunday: false,
    }),
  ).rejects.toThrow();
  await first.stop?.();

  // Persists across restart alongside existing preset habits.
  const second = await host.start(createExtension());
  expect(second.panel().items?.[0]?.sublabel).toStartWith("Mon, Wed, Fri");
  expect(await second.runTool("list_habits", {})).toMatchObject({
    success: true,
    data: {
      habits: [{ name: "Gym", schedule: ["monday", "wednesday", "friday"] }],
    },
  });

  // Saving Mon-Fri from the days form collapses back to the weekdays preset.
  await second.panel().items?.[0]?.onClick?.();
  await second
    .panel()
    .items?.find((i) => i.label === "Specific days")
    ?.onClick?.();
  await second.formPanel().onSubmit?.({
    monday: true,
    tuesday: true,
    wednesday: true,
    thursday: true,
    friday: true,
    saturday: false,
    sunday: false,
  });
  expect(second.panel().items?.[0]?.sublabel).toStartWith("weekdays");
  await second.panel().items?.[0]?.onClick?.();
  expect(
    second.panel().items?.find((i) => i.label === "Weekdays")?.actionLabel,
  ).toBe("Selected");

  // Removing a habit from chat while its Habit days form is open returns cleanly to the list.
  await second
    .panel()
    .actions?.find((a) => a.label === "Pick days")
    ?.onClick();
  expect(second.formPanel().title).toBe("Habit days");
  const [firstHabit] = (
    (await second.runTool("list_habits", {})).data as {
      habits: { id: string }[];
    }
  ).habits;
  if (!firstHabit) throw new Error("Expected a habit to remove");
  await second.runTool("remove_habit", { id: firstHabit.id });
  expect(second.panel().title).toBe("Habit companion");
  expect(second.panel().items).toEqual([]);
  await second.stop?.();
});

it("loads legacy preset-only persisted state cleanly alongside custom schedules", async () => {
  const host = companionHost();
  host.saved.set("state", {
    habits: [
      {
        id: crypto.randomUUID(),
        name: "Read",
        schedule: "weekdays",
        started: "2026-12-01",
        days: ["2026-12-03"],
      },
    ],
    reminder: { enabled: false },
  });
  const { runTool, stop } = await host.start(createExtension());
  expect(await runTool("list_habits", {})).toMatchObject({
    success: true,
    data: { habits: [{ name: "Read", schedule: "weekdays" }] },
  });
  await stop?.();
});
