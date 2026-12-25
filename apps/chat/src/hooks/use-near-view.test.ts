import { afterEach, describe, expect, it } from "bun:test";
import React, { act } from "react";
import { renderHook } from "./test-hook-harness";
import { useNearView } from "./use-near-view";

const originalObserver = globalThis.IntersectionObserver;

afterEach(() => {
  globalThis.IntersectionObserver = originalObserver;
});

describe("useNearView", () => {
  it("observes with a 400px margin, flips true on intersection, and disconnects cleanly", async () => {
    const observed: Element[] = [];
    let disconnects = 0;
    let lastOptions: IntersectionObserverInit | undefined;
    let trigger: IntersectionObserverCallback | null = null;

    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = "400px";
      readonly scrollMargin = "400px";
      readonly thresholds = [0];

      constructor(
        callback: IntersectionObserverCallback,
        options?: IntersectionObserverInit,
      ) {
        trigger = callback;
        lastOptions = options;
      }

      observe(target: Element): void {
        observed.push(target);
      }
      unobserve(): void {}
      disconnect(): void {
        disconnects += 1;
      }
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }

    globalThis.IntersectionObserver = MockIntersectionObserver;

    const hook = await renderHook(
      () => useNearView<HTMLDivElement>(),
      ({ ref }) => React.createElement("div", { ref }),
    );
    expect(hook.current().isNear).toBe(false);
    expect(observed).toHaveLength(1);
    expect(lastOptions).toEqual({ rootMargin: "400px", scrollMargin: "400px" });

    // Non-intersecting entry keeps isNear false.
    await act(async () => {
      trigger?.(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(hook.current().isNear).toBe(false);
    expect(disconnects).toBe(0);

    // Intersecting entry turns isNear true and disconnects observer.
    await act(async () => {
      trigger?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(hook.current().isNear).toBe(true);
    expect(disconnects).toBe(1);

    await hook.unmount();
  });
});
