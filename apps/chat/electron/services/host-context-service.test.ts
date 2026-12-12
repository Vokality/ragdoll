import { expect, it, jest } from "bun:test";
import {
  HostContextService,
  type DeviceReading,
  type TransferPreferences,
} from "./host-context-service.js";

it("settles repeated link changes once, resamples on wake, and stops pending work on shutdown", () => {
  jest.useFakeTimers();
  let link: DeviceReading["link"] = "offline";
  let resumes = 0;
  const focus: boolean[] = [];
  const host = new HostContextService(
    () => ({ source: "battery", link }),
    async () => ({ saver: "unknown", cost: "unknown" }),
    () => {},
    (value) => focus.push(value),
    () => {
      resumes++;
    },
  );
  try {
    expect(host.backgroundReady()).toBe(false);
    host.windowChanged({ visibility: "visible", focused: true });
    host.windowChanged({ visibility: "visible", focused: false });
    expect(host.presentation()).toEqual({ motion: "quiet", offline: true });
    expect(focus).toEqual([true, false]);
    link = "available";
    host.refreshLink();
    jest.advanceTimersByTime(1000);
    link = "offline";
    host.refreshLink();
    jest.advanceTimersByTime(2000);
    expect(resumes).toBe(0);
    host.suspend();
    link = "available";
    host.refresh(true);
    expect(host.presentation()).toEqual({ motion: "quiet", offline: false });
    expect(host.signals.lifecycle.getSnapshot().wakeSequence).toBe(1);
    expect(host.backgroundReady()).toBe(false);
    host.refreshLink();
    jest.advanceTimersByTime(2000);
    expect(resumes).toBe(1);
    expect(host.backgroundReady()).toBe(true);
    host.suspend();
    host.windowChanged({ visibility: "visible", focused: true });
    expect(host.presentation().motion).toBe("paused");
    host.refresh(true);
    expect(host.presentation().motion).toBe("full");
    host.destroy();
    jest.advanceTimersByTime(2000);
    expect(resumes).toBe(1);
  } finally {
    host.destroy();
    jest.useRealTimers();
  }
});

it("does not infer saver from source or apply stale preferences across networks", async () => {
  const first = Promise.withResolvers<TransferPreferences>();
  const second = Promise.withResolvers<TransferPreferences>();
  const readings = [first, second];
  const host = new HostContextService(
    () => ({ source: "external", link: "available" }),
    () => {
      const next = readings.shift();
      if (!next) throw new Error("Unexpected sample");
      return next.promise;
    },
    () => {},
    () => {},
    () => {},
  );
  try {
    expect(host.signals.power.getSnapshot().saver).toBe("unknown");
    host.windowChanged({ visibility: "visible", focused: true });
    second.resolve({ saver: "on", cost: "metered" });
    await second.promise;
    first.resolve({ saver: "off", cost: "unmetered" });
    await first.promise;
    expect(host.signals.power.getSnapshot()).toEqual({
      source: "external",
      saver: "on",
    });
    expect(host.signals.connectivity.getSnapshot()).toEqual({
      link: "available",
      cost: "metered",
    });
    expect(host.presentation().motion).toBe("reduced");
    host.windowChanged({ visibility: "hidden", focused: false });
    expect(host.presentation().motion).toBe("paused");
  } finally {
    host.destroy();
  }
});
