import { describe, expect, it } from "bun:test";
import { act } from "react";
import type { ExtensionManagementService } from "../application/extension-management-service";
import { renderHook } from "./test-hook-harness";
import { useExtensionSettings } from "./use-extension-settings";

describe("useExtensionSettings", () => {
  it("tracks pending per-extension toggles and surfaces errors from failed concurrent toggles", async () => {
    const toggleA = Promise.withResolvers<string[]>();
    const toggleB = Promise.withResolvers<string[]>();
    const toggled: string[] = [];

    const service = {
      loadOverview: async () => ({
        available: [],
        builtIn: [],
        configurable: [],
        disabled: [],
        installed: [],
      }),
      toggle: (id: string) => {
        toggled.push(id);
        return id === "ext-a" ? toggleA.promise : toggleB.promise;
      },
      install: async () => ({ success: false as const, error: "unused" }),
      installMarketplace: async () => ({
        success: false as const,
        error: "unused",
      }),
      uninstall: async () => ({ success: true as const }),
      checkUpdates: async () => [],
      update: async () => ({ success: false as const, error: "unused" }),
      retryExtension: async () => ({ success: true as const }),
    } as unknown as ExtensionManagementService;

    const hook = await renderHook(() => useExtensionSettings(service, true));

    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => {
      first = hook.current().toggle("ext-a");
      // Re-entrant toggle on ext-a while in flight is ignored.
      void hook.current().toggle("ext-a");
      second = hook.current().toggle("ext-b");
    });

    expect(toggled).toEqual(["ext-a", "ext-b"]);
    expect(hook.current().pendingOperations.get("ext-a")).toBe("toggle");
    expect(hook.current().pendingOperations.get("ext-b")).toBe("toggle");

    // ext-b advances refreshGeneration and succeeds, then ext-a rejects:
    // ext-a's failure MUST still surface a notice rather than being dropped.
    await act(async () => {
      toggleB.resolve(["ext-b"]);
      await second;
    });
    await act(async () => {
      toggleA.reject(new Error("Could not disable ext-a"));
      await first;
    });

    expect(hook.current().notice).toEqual({
      tone: "error",
      text: "Could not disable ext-a",
    });
    expect(hook.current().pendingOperations.size).toBe(0);

    await hook.unmount();
  });
});
