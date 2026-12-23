import { expect, it } from "bun:test";
import { companionHost } from "../../ragdoll-extensions/tests/companion-host.js";
import { createExtension, progress } from "./index.js";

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
