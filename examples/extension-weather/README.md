# Example Weather Extension

A self-contained Ragdoll extension package demonstrating the canonical
manifest, `createExtension(config?)` export, and host-owned configuration.

## Build

```bash
bun run --filter @example/ragdoll-extension-weather build
```

## Package contract

`package.json` declares the extension ID, entrypoint, provided tool, card and
view capabilities, config schema, and optional `config` host capability.
`src/index.ts` exports one factory. The loader calls `createExtension`
and passes the host's stored config values; the runtime also reads
`host.config` so settings changes apply without a factory-only default.

```ts
import { createExtension } from "@example/ragdoll-extension-weather";
import {
  createRegistry,
  type ExtensionHostEnvironment,
} from "@vokality/ragdoll-extensions";

const host: ExtensionHostEnvironment = {
  capabilities: new Set(["config"]),
  config: {
    getSchema: () => ({}),
    getValues: () => ({ defaultUnits: "fahrenheit" }),
    getStatus: () => ({
      isConfigured: true,
      missingFields: [],
      values: { defaultUnits: "fahrenheit" },
    }),
    subscribe: () => () => undefined,
    setValue: async () => undefined,
    isConfigured: () => true,
  },
};

const weather = createExtension();
const registry = createRegistry({
  now: Date.now,
  onListenerError: console.error,
});
await registry.register(weather, { host });
```

Factory arguments are an in-process override used only when the host does
not grant `config` (for example packed-package smoke tests). Lumen stores
`defaultUnits` in host application storage and injects `host.config`.

```ts
import { createLoader } from "@vokality/ragdoll-extensions/loader";

await loader.loadPackage("@example/ragdoll-extension-weather", {
  defaultUnits: "celsius",
});
```

## Interactive card

Call `getWeather` for Paris and Tokyo. Both appear in `weather.main`. Each section has a **Switch units** action. The framework includes the city’s section ID when routing a click so only that city changes. The card shows sample data and resets when the extension unloads. Switching units leaves the host’s default unchanged.

The tool and card share a map created during activation. Each lookup or click updates that map and publishes a new panel. The host owns transport, focus, pending feedback and error handling. The package smoke test exercises both directions through the installed framework.

## Conversation view

`getWeather` also returns `view: { id: "city", params: { location, units } }`. The host shows that city in the conversation and saves only the ID and parameters. After a restart it calls `open(params)` on the `city` view to rebuild the panel. `open` checks its parameters and returns `null` for a city it does not know. Switching units there changes only that panel, not the card.

## Tool

`getWeather` accepts a city name and optional `celsius` or `fahrenheit`
units. It uses deterministic mock data so the example needs no network or
secret. **Try Paris** prepares an editable example. Requests outside New York,
London, Tokyo, Sydney and Paris return a tool error listing those cities and
leave the existing sections unchanged. Use web search for live conditions.

Use this package as the structural template for new extensions; replace
its domain behavior and package metadata rather than adding host-specific
imports. For OAuth and secret configuration, see the
[extension host guide](../../docs/extension-host-oauth.md).
