import { expect, it } from "bun:test";
import type { Milestone } from "@vokality/ragdoll-extensions";
import { DailyActivityService } from "./daily-activity-service.js";

it("lets each extension report only its own kind of achievement to the garden", async () => {
  const service = new DailyActivityService();
  const received: Milestone[] = [];
  service.grant("garden")?.onMilestone?.(async (event) => {
    received.push(event);
  });
  const kinds = {
    tasks: "task",
    habits: "habit",
    pomodoro: "focus",
    "flash-cards": "review",
  } as const;
  for (const [id, kind] of Object.entries(kinds))
    await service.grant(id)?.celebrate?.({ kind, id: `${id}-1` });
  expect(received.map(({ kind }) => kind)).toEqual([
    "task",
    "habit",
    "focus",
    "review",
  ]);
  await expect(
    service.grant("tasks")?.celebrate?.({ kind: "focus", id: "borrowed" }),
  ).rejects.toThrow("Unexpected achievement type");
  expect(received).toHaveLength(4);
  expect(service.grant("tic-tac-toe")).toBeUndefined();
});

it("keeps an achievement when the garden cannot save it, and forgets an extension that was turned off", async () => {
  const service = new DailyActivityService();
  service.grant("garden")?.onMilestone?.(async () => {
    throw new Error("disk full");
  });
  const tasks = service.grant("tasks");
  await tasks?.celebrate?.({ kind: "task", id: "one" });
  const summaries = service.grant("daily-briefing")?.summaries;
  tasks?.publish?.({ title: "Tasks", detail: "1 open" });
  expect(summaries?.getSnapshot()).toEqual([
    { title: "Tasks", detail: "1 open" },
  ]);
  service.release("tasks");
  expect(summaries?.getSnapshot()).toEqual([]);
  tasks?.publish?.({ title: "Tasks", detail: "Late" });
  expect(summaries?.getSnapshot()).toEqual([]);
});
