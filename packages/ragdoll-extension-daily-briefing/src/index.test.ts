import { expect, it, setSystemTime } from "bun:test";
import { companionHost } from "../../ragdoll-extensions/tests/companion-host.js";
import { createExtension } from "./index.js";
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
    expect(host.notifications).toEqual(["Good morning"]);
    await stop?.();
    expect(host.scheduled.size).toBe(0);
  } finally {
    setSystemTime();
  }
});
