import { describe, expect, it } from "bun:test";
import {
  createRegistry,
  type ExtensionHostCapability,
  type ExtensionHostEnvironment,
  type HostConfigCapability,
} from "@vokality/ragdoll-extensions";
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import packageJson from "../package.json" with { type: "json" };
import { createExtension } from "./index.js";

function configHost(
  values: Record<string, string | number | boolean>,
): ExtensionHostEnvironment {
  const config: HostConfigCapability = {
    getSchema: () => ({}),
    getValues: () => values,
    getStatus: () => ({
      isConfigured: true,
      missingFields: [],
      values,
    }),
    subscribe: () => () => undefined,
    setValue: async () => undefined,
    isConfigured: () => true,
  };
  return {
    capabilities: new Set<ExtensionHostCapability>(["config"]),
    config,
  };
}

describe("Weather extension", () => {
  it("declares optional host config in package and runtime manifests", () => {
    const descriptor = createExtensionPackageDescriptor(
      parseExtensionPackageJson(JSON.stringify(packageJson)),
    );
    expect(descriptor?.optionalCapabilities).toEqual(["config"]);
    expect(createExtension().manifest.optionalCapabilities).toEqual(["config"]);
  });

  it("uses factory defaultUnits when host config is absent", async () => {
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension({ defaultUnits: "fahrenheit" }), {
      host: { capabilities: new Set() },
    });
    const result = await registry.executeTool("getWeather", {
      location: "Paris",
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ units: "fahrenheit" });
    await registry.destroy();
  });

  it("prefers host.config defaultUnits over factory arguments", async () => {
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await registry.register(createExtension({ defaultUnits: "celsius" }), {
      host: configHost({ defaultUnits: "fahrenheit" }),
    });
    const result = await registry.executeTool("getWeather", {
      location: "Paris",
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ units: "fahrenheit" });
    await registry.destroy();
  });
});

it("keeps each activation's sample card independent and rejects unsupported locations", async () => {
  const registry = createRegistry({
    now: Date.now,
    onListenerError: (error) => {
      throw error;
    },
  });
  const extension = createExtension();
  const host: ExtensionHostEnvironment = { capabilities: new Set() };
  await registry.register(extension, { host });
  const lookup = (location: string) =>
    registry.executeTool("getWeather", { location });
  await lookup("Tokyo");
  await lookup("  tokyo ");
  expect((await lookup("constructor")).success).toBe(false);
  expect(
    registry.getSlot("weather.main")?.slot.state.getState().panel,
  ).toMatchObject({
    sections: [{ id: "tokyo", items: [{ label: "28°C · humid" }] }],
  });
  await registry.unregister("weather");
  await registry.register(extension, { host });
  expect(
    registry.getSlot("weather.main")?.slot.state.getState().panel,
  ).toMatchObject({ sections: [] });
  await registry.destroy();
});

it("rebuilds a city in the conversation from saved parameters", async () => {
  const registry = createRegistry({
    now: Date.now,
    onListenerError: (error) => {
      throw error;
    },
  });
  await registry.register(createExtension(), {
    host: { capabilities: new Set() },
  });
  const { view } = await registry.executeTool("getWeather", {
    location: "Paris",
    units: "celsius",
  });
  expect(view).toEqual({
    id: "city",
    params: { location: "paris", units: "celsius" },
  });
  const city = registry.getView("weather", "city")?.view;
  const store = await city?.open(view?.params ?? null);
  const section = () => {
    const panel = store?.getState().panel;
    return panel?.type === "list" ? panel.sections?.[0] : undefined;
  };
  expect(section()?.items[0]?.label).toBe("18°C · rainy");
  await section()?.actions?.[0]?.onClick();
  expect(section()?.items[0]?.label).toBe("64°F · rainy");
  // The card keeps its own units.
  expect(
    registry.getSlot("weather.main")?.slot.state.getState().panel,
  ).toMatchObject({
    sections: [{ id: "paris", items: [{ label: "18°C · rainy" }] }],
  });
  expect(
    await city?.open({ location: "Atlantis", units: "celsius" }),
  ).toBeNull();
  await registry.destroy();
});
