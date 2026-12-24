import { describe, expect, it } from "bun:test";
import { ExtensionRecoveryState } from "./extension-recovery-state.js";

describe("ExtensionRecoveryState", () => {
  it("reports only enabled extensions that stopped repeatedly and deduplicates transitions", () => {
    const transitions: (string | null)[] = [];
    const recovery = new ExtensionRecoveryState((name) =>
      transitions.push(name),
    );
    const enabledNames = new Map<string, string>([
      ["broken-start", "Broken Start"],
      ["crasher", "Crasher"],
    ]);
    const resolveName = (id: string) => enabledNames.get(id) ?? null;

    recovery.recordStartFailure("broken-start");
    recovery.reportIfChanged(resolveName);
    expect(recovery.hasFailure("broken-start")).toBe(true);
    expect(recovery.getStoppedExtension(resolveName)).toBeNull();
    expect(transitions).toEqual([]);

    recovery.recordCrashStop("crasher");
    recovery.reportIfChanged(resolveName);
    recovery.reportIfChanged(resolveName);
    expect(recovery.getStoppedExtension(resolveName)).toBe("Crasher");
    expect(transitions).toEqual(["Crasher"]);

    enabledNames.delete("crasher");
    recovery.reportIfChanged(resolveName);
    expect(recovery.getStoppedExtension(resolveName)).toBeNull();
    expect(transitions).toEqual(["Crasher", null]);

    enabledNames.set("crasher", "Crasher");
    recovery.clearFailure("crasher");
    recovery.reportIfChanged(resolveName);
    expect(recovery.hasFailure("crasher")).toBe(false);
    expect(transitions).toEqual(["Crasher", null]);
  });

  it("limits immediate crash restarts to a burst of three and resets on eviction", () => {
    const recovery = new ExtensionRecoveryState(() => undefined);
    const mayRestart = recovery.prepareRestart("crasher");

    expect([mayRestart(), mayRestart(), mayRestart(), mayRestart()]).toEqual([
      true,
      true,
      true,
      false,
    ]);

    recovery.recordCrashStop("crasher");
    recovery.evict("crasher");
    expect(recovery.hasFailure("crasher")).toBe(false);
    expect(recovery.prepareRestart("crasher")()).toBe(true);
  });
});
