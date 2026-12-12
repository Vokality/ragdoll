import { expect, it } from "bun:test";
import {
  createHostContext,
  createRegistry,
  type RagdollExtension,
  type HostSignal,
  type HostPower,
} from "../src/index.js";
import { parseExtensionPackageJson } from "../src/loader.js";

it("commits one frozen observation before notification and isolates failing listeners", () => {
  const errors: unknown[] = [];
  const { signals, update } = createHostContext((error) => errors.push(error));
  const readings: string[] = [];
  signals.lifecycle.subscribe(() => {
    throw new Error("Broken extension");
  });
  const unsubscribe = signals.lifecycle.subscribe((next, previous) => {
    readings.push(
      [
        previous.wakeSequence,
        next.wakeSequence,
        signals.connectivity.getSnapshot().link,
      ].join("/"),
    );
  });
  const lifecycle = { phase: "running", wakeSequence: 1 } as const;
  update({ lifecycle, connectivity: { link: "offline", cost: "unknown" } });
  expect(Object.isFrozen(signals.lifecycle.getSnapshot())).toBe(true);
  update({ lifecycle: { ...lifecycle } });
  unsubscribe();
  update({ lifecycle: { ...lifecycle, wakeSequence: 2 } });
  expect(readings).toEqual(["0/1/offline"]);
  expect(errors).toHaveLength(2);
});

it("validates signal names at the package boundary", () => {
  const manifest = (name: string) =>
    JSON.stringify({
      name: "sample",
      version: "1.0.0",
      ragdollExtension: {
        id: "sample",
        name: "Sample",
        entry: "index.js",
        capabilities: [],
        canDisable: true,
        requiredCapabilities: ["power"],
        optionalCapabilities: ["lifecycle", "appWindow", name],
      },
    });
  expect(
    parseExtensionPackageJson(manifest("connectivity")).ragdollExtension
      ?.optionalCapabilities,
  ).toContain("connectivity");
  expect(() => parseExtensionPackageJson(manifest("wifiName"))).toThrow();
});

it("scopes grants and cleans up failed activations, unloads and late subscriptions", async () => {
  const { signals, update } = createHostContext(console.error);
  const registry = createRegistry({
    now: Date.now,
    onListenerError: console.error,
  });
  const host = {
    capabilities: new Set(["connectivity", "power"] as const),
    ...signals,
  };
  const granted: HostSignal<HostPower>[] = [];
  let count = 0;
  function extension(id: string, fail: boolean): RagdollExtension {
    return {
      manifest: {
        id,
        name: id,
        version: "1",
        requiredCapabilities: [],
        optionalCapabilities: ["power"],
      },
      activate(environment) {
        expect(environment.connectivity).toBeUndefined();
        expect(environment.capabilities.has("connectivity")).toBe(false);
        if (!environment.power) throw new Error("missing power");
        granted.push(environment.power);
        environment.power.subscribe(() => {
          count++;
        });
        if (fail) throw new Error("Activation failed");
        return {
          services: [
            {
              name: "readPower",
              handler: () => environment.power?.getSnapshot(),
            },
          ],
        };
      },
    };
  }
  await expect(
    registry.register(extension("broken", true), { host }),
  ).rejects.toThrow("Activation failed");
  await registry.register(extension("ok", false), { host });
  update({ power: { source: "battery", saver: "off" } });
  expect(count).toBe(1);
  await registry.unregister("ok");
  update({ power: { source: "external", saver: "on" } });
  expect(count).toBe(1);
  expect(() => granted[1]?.subscribe(() => {})).toThrow("unloaded");
  await registry.destroy();
});
