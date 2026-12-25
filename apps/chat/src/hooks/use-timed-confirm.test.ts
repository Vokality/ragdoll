import { afterEach, describe, expect, it } from "bun:test";
import { act } from "react";
import { renderHook } from "./test-hook-harness";
import { useTimedConfirm } from "./use-timed-confirm";

const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;

afterEach(() => {
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
});

describe("useTimedConfirm", () => {
  it("arms on first click, ignores double-click second half, disarms after 4s, and clears timers on unmount", async () => {
    const scheduled: { id: number; callback: () => void; delay: number }[] = [];
    const cleared: number[] = [];
    let nextTimer = 1;

    globalThis.setTimeout = ((callback: () => void, delay?: number) => {
      const id = nextTimer++;
      scheduled.push({ id, callback, delay: delay ?? 0 });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
      if (typeof id === "number") cleared.push(id);
    }) as typeof clearTimeout;

    const hook = await renderHook(() => useTimedConfirm());
    expect(hook.current().isArmed).toBe(false);

    // First click arms and schedules a 4000ms timeout.
    let confirmed = true;
    await act(async () => {
      confirmed = hook.current().press({ detail: 1 });
    });
    expect(confirmed).toBe(false);
    expect(hook.current().isArmed).toBe(true);
    expect(scheduled[0]?.delay).toBe(4000);

    // Second click of a double-click (detail > 1) does NOT confirm.
    await act(async () => {
      confirmed = hook.current().press({ detail: 2 });
    });
    expect(confirmed).toBe(false);
    expect(hook.current().isArmed).toBe(true);

    // Timer expiry disarms the button.
    await act(async () => {
      scheduled[0]?.callback();
    });
    expect(hook.current().isArmed).toBe(false);

    // Re-arm and confirm with a separate single click.
    await act(async () => {
      hook.current().press({ detail: 1 });
    });
    await act(async () => {
      confirmed = hook.current().press({ detail: 1 });
    });
    expect(confirmed).toBe(true);
    expect(hook.current().isArmed).toBe(false);

    // Re-arm and unmount clears the pending timeout.
    await act(async () => {
      hook.current().press({ detail: 1 });
    });
    const activeTimerId = scheduled.at(-1)?.id;
    await hook.unmount();
    expect(cleared).toContain(activeTimerId!);
  });
});
