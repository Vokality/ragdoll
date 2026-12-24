# @vokality/ragdoll-extensions

React-free extension contracts, lifecycle management, capability registration, and serializable slot state for Ragdoll hosts.

## Package boundaries

- `@vokality/ragdoll-extensions`: extension contracts, registry, host capabilities, config schemas, and React-free slot state.
- `@vokality/ragdoll-extensions/loader`: package discovery and loading through host-supplied filesystem and import adapters.
- `@vokality/ragdoll-extensions/slots`: explicit React-free slot entrypoint.
- `@vokality/ragdoll-extensions/ui`: optional React components and hooks.

Built-in extensions are independent packages. Import them directly from `@vokality/ragdoll-extension-character`, `@vokality/ragdoll-extension-tasks`, `@vokality/ragdoll-extension-working-list`, `@vokality/ragdoll-extension-notes`, `@vokality/ragdoll-extension-pomodoro`, `@vokality/ragdoll-extension-tic-tac-toe`, `@vokality/ragdoll-extension-flash-cards`, or `@vokality/ragdoll-extension-canvas`.

## Installation

```bash
bun add @vokality/ragdoll-extensions
```

Add React and React DOM if the host uses the `/ui` entrypoint:

```bash
bun add react react-dom
```

## Create and register an extension

```ts
import {
  createExtension,
  createRegistry,
  type ExtensionHostEnvironment,
} from "@vokality/ragdoll-extensions";

const weather = createExtension({
  id: "weather",
  name: "Weather",
  version: "1.0.0",
  tools: [
    {
      activity: { label: "Checking the weather" },
      definition: {
        type: "function",
        function: {
          name: "getWeather",
          description: "Get weather for a city",
          parameters: {
            type: "object",
            properties: { location: { type: "string" } },
            required: ["location"],
          },
        },
      },
      validate: (args) =>
        typeof args.location === "string"
          ? { valid: true }
          : { valid: false, error: "location is required" },
      handler: async ({ location }) => ({
        success: true,
        data: { location, condition: "sunny" },
      }),
    },
  ],
});

const host: ExtensionHostEnvironment = { capabilities: new Set() };
const registry = createRegistry({
  now: Date.now,
  onListenerError: console.error,
});
await registry.register(weather, { host });

const tools = registry.getAllTools();
const result = await registry.executeTool("getWeather", { location: "Paris" });
```

Registration is transactional: invalid, duplicate, conflicting, or partially activated contributions are rejected and cleaned up. Unregistration removes capability indexes before invoking extension cleanup.

## Showing activity

Use `registry.getToolActivity(name)` to resolve a registered tool's foreground label and icon separately from its model definition. A tool can use the default extension identity, opt out with `activity: false`, or provide a static label of up to 48 characters and an optional `slotId` belonging to the same extension.

For canvas and grid panels, publish an optional `change: { revision, ids }` with the new content. Use a nonnegative integer revision and up to 100 ordered element or cell IDs. The shared renderer animates only new revisions while mounted. Hosts can display the complete snapshot without animation.

## Working inside a conversation

A tool handler receives `context.signal`, which aborts when the user stops the reply, and `context.reportProgress({ current, total, label })`. Its result can do two more things.

- `view: { id, params }` places one of the extension’s `views` in the conversation. The host saves the ID and parameters, and calls `open(params)` to rebuild the panel after a restart.
- `inputRequired: { message, fields, submitLabel, state }` asks the user a question. The host calls the handler again with `context.input` once they answer.

Set `effect` to `read`, `write` or `destructive`. Hosts ask for approval before a destructive call and show the text from `confirmation(args)`. Use `references` to offer items the user can attach to a message, and `matchReferences` to search them. Hosts can read state channels and open cards to tell the model what is on screen, so keep secrets out of both.

The [author guide](https://vokality.github.io/ragdoll/extensions/conversation.html) has an example of each.

## Connecting a remote card

The `/slots` entrypoint owns the interaction contract. Bind each request to the same registration that produced the snapshot. Use the current slot state when delivering an action.

```ts
import {
  dispatchSlotAction,
  hydrateSlotState,
  serializeSlotState,
  slotActionRequestSchema,
} from "@vokality/ragdoll-extensions/slots";

// With the Weather example registered
const entry = registry.getSlot("weather.main");
if (!entry) throw new Error("Weather card unavailable");
const snapshot = structuredClone(serializeSlotState(entry.slot.state.getState()));
const remote = hydrateSlotState(snapshot, async (request) => {
  const current = registry.getSlot(entry.slot.id);
  if (current?.instanceId !== entry.instanceId) throw new Error("Card changed");
  const action = slotActionRequestSchema.parse(structuredClone(request));
  await dispatchSlotAction(current.slot.state.getState(), action);
});
```

This example uses a structured clone in place of the transport. In a separate process, validate the sender and parse the request on the receiving side. Serialize each new snapshot and let the renderer update the existing store. Section actions and section items carry their section ID, so siblings in separate sections can reuse local IDs.

## Host capabilities

Extensions access runtime services only through `ExtensionHostEnvironment`. Declare required capabilities in the runtime manifest and package manifest. The registry rejects activation when the host does not provide them.

Supported host boundaries include storage, logging, timers, scheduling, IPC, notifications, conversation events, OAuth, config and device context. Extension packages should not import an app or host implementation.

### Publish conversation events

Declare `conversationEvents` in `requiredCapabilities` when an extension needs
to record agent-visible activity:

```ts
if (!host.conversationEvents) {
  throw new Error("This extension requires conversationEvents");
}

await host.conversationEvents.publish({
  type: "sync.completed",
  payload: { changed: 3 },
  turnPolicy: "record-only",
});
```

Every accepted event becomes internal conversation context. Use `record-only`
when the next normal turn can consume the event. Use `start-turn` when core
should immediately ask the agent to evaluate the event. The agent can still
finish an event-triggered turn silently.

Core owns event IDs, source attribution, timestamps, persistence, model turns,
and renderer projection. Extensions cannot create visible messages directly.

## Load extension packages

The loader does not own a filesystem or assume a runtime. A Bun service, Electron main process, or another host supplies the adapter:

```ts
import { createLoader } from "@vokality/ragdoll-extensions/loader";

const loader = createLoader(registry, {
  packageRoots: [{ path: extensionsDirectory, layout: "installed" }],
  fileSystem: hostFileSystem,
  hostEnvironment: host,
});

const discovered = await loader.discoverPackages();
const result = await loader.loadPackage(discovered[0], {
  defaultUnits: "celsius",
});
```

An extension package declares `ragdollExtension` metadata in `package.json`. The loader verifies required host capabilities and checks that declared runtime capability types match the contribution before considering the package loaded.

## Slot state across IPC

Use the React-free state helpers inside extensions and serialize before crossing a process boundary:

```ts
import {
  createSlotState,
  serializeSlotState,
} from "@vokality/ragdoll-extensions/slots";

const state = createSlotState(
  {
    badge: 1,
    visible: true,
    panel: { type: "list", title: "Tasks", items: [] },
  },
  console.error,
);

const payload = serializeSlotState(state.getState());
```

Hosts can check an incoming state with `serializedSlotStateSchema`. It shortens text and lists that are too long. The [author guide](https://vokality.github.io/ragdoll/extensions/cards-and-host.html) lists the limits.

Serialization removes callbacks while preserving `canClick`, `canToggle`, and `canSubmit`. The host routes action IDs back to the owning slot; executable functions never cross IPC.

## Events and cleanup

```ts
const unsubscribe = registry.on("capability:registered", (event) => {
  console.log(event.extensionId, event.capabilityType, event.capabilityId);
});

await registry.unregister("weather");
unsubscribe();
await registry.destroy();
```

Registration reserves the extension ID while activation is pending; another registration for that ID rejects, including a replacement. Different IDs may activate concurrently, but global capability conflicts are checked before their contributions become visible. Failed registration disposes the activated contribution.

The registry stops waiting for an activation after 15 seconds, for a cleanup after 3 seconds and for a tool after 2 minutes without a progress report. A tool that keeps running after its signal aborts is abandoned after one second.

Destroying a registry closes it to new registrations and waits for pending activations to clean up before removing registered extensions. Create a new registry to start another host lifetime.

## Card interactions and lifetime

Use `ExtensionSlot.suggestion` for a starter prompt and `PanelFrame.draft` for a prompt about the current card. Both take a single-line `label` (1–24 characters) and `prompt` (1–500 characters). Hosts let the user edit and send the draft.

Create one `createOperationQueue()` per activation for tools and card actions that share state. Use `enqueue` for writes and reads that depend on earlier writes. Validate and persist the candidate before publishing it. A rejection leaves the queue usable. During disposal, await `close()` to let running work finish and reject queued and future calls.

For time-sensitive cards, derive the view from the current time and the next deadline. Subscribe to `lifecycle` and reconcile when the wake sequence changes. Cancel outstanding timers and call the returned unsubscribe function during disposal.

## Device and window signals

Declare `lifecycle`, `power`, `appWindow` or `connectivity` in the package and runtime capability lists. Use optional grants for enhancements. Each signal has a synchronous `getSnapshot()` and a `subscribe((current, previous) => …)` that returns an unsubscribe function. The registry releases subscriptions on activation failure and unload.

```ts
import type { ExtensionHostEnvironment } from "@vokality/ragdoll-extensions";

function observeWake(host: ExtensionHostEnvironment, reconcile: () => void) {
  const stop = host.lifecycle?.subscribe((current, previous) => {
    if (current.wakeSequence !== previous.wakeSequence) reconcile();
  });
  reconcile();
  return () => stop?.();
}
```

Hosts create a shared store with `createHostContext(reportError)`. Pass declared signals to the host environment and advertise their keys in `capabilities`. Only the host keeps `update` and the aggregate `snapshot`. A network link can be available while a service is down. An unknown transfer cost gives no assurance that data is free.
