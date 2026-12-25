import { afterEach, expect, it, setSystemTime } from "bun:test";
import { companionHost } from "../../ragdoll-extensions/tests/companion-host.js";
import { virtualTimers } from "../../ragdoll-extensions/tests/virtual-timers.js";
import { createExtension } from "./index.js";

afterEach(() => setSystemTime());

it("greets by the time of day and reminds each morning while Lumen stays open", async () => {
  setSystemTime(new Date("2026-12-03T10:00"));
  const clock = virtualTimers();
  const host = companionHost({}, clock.timers);
  const { panel, stop } = await host.start(createExtension());
  expect(panel().status?.label).toStartWith("Good morning");
  await panel().actions?.[0]?.onClick();
  await clock.advanceTo("2026-12-03T12:01");
  expect(panel().status?.label).toStartWith("Good afternoon");
  await clock.advanceTo("2026-12-05T08:01");
  expect(host.notifications).toMatchObject([
    { title: "Good morning" },
    { title: "Good morning" },
  ]);
  await panel().actions?.[0]?.onClick();
  await clock.advanceTo("2026-12-06T09:00");
  expect(host.notifications).toHaveLength(2);
  await stop?.();
  expect(clock.pending.size).toBe(0);
});

it("works alone, starts quiet, and sends one opted-in reminder across repeated wake events", async () => {
  setSystemTime(new Date(2026, 11, 3, 7, 55));
  try {
    const host = companionHost();
    const { panel, stop } = await host.start(createExtension());
    expect(panel().items).toEqual([]);
    expect(host.notifications).toEqual([]);
    await panel().actions?.[0]?.onClick();
    setSystemTime(new Date(2026, 11, 3, 8, 10));
    for (const wakeSequence of [1, 2])
      host.context.update({ lifecycle: { phase: "running", wakeSequence } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.notifications).toMatchObject([{ title: "Good morning" }]);
    await stop?.();
    expect(host.scheduled.size).toBe(0);
  } finally {
    setSystemTime();
  }
});

it("exposes get_daily_briefing as read-only and projects weather sky into the card scene", async () => {
  setSystemTime(new Date("2026-12-03T10:00"));
  const host = companionHost({
    summaries: {
      getSnapshot: () => [
        {
          extensionId: "weather-companion",
          title: "Lisbon",
          detail: "18°C · Clear",
          sky: "clear",
          night: false,
          updatedAt: Date.now(),
        },
      ],
      subscribe: () => () => undefined,
    },
  });
  const started = await host.start(createExtension());
  const tool = started.tools.find(
    (t) => t.definition.function.name === "get_daily_briefing",
  );
  expect(tool?.effect).toBe("read");
  expect(started.panel().scene).toMatchObject({
    sky: "clear",
    night: false,
    caption: { label: "Lisbon", detail: "18°C · Clear" },
  });
  const result = await started.runTool("get_daily_briefing", {});
  expect(result.success).toBe(true);
  expect(result.data).toMatchObject({
    entries: [{ extensionId: "weather-companion", title: "Lisbon" }],
  });
  await started.stop?.();
});
