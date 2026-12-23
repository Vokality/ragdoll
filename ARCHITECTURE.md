# Ragdoll Architecture

## Dependency direction

```text
apps/chat ─────────────────────> @vokality/ragdoll
    │
    ├──> first-party extensions ──┐
    │                            │
    └────────────────────────────┼──> @vokality/ragdoll-extensions
examples/extension-weather ──────┘
```

The framework never imports an app or a first-party extension. Extension packages never import an app or one another. Apps compose packages and implement runtime-specific adapters.

## Character package

`@vokality/ragdoll` owns the React character and its domain model:

- controllers coordinate expression, head pose, actions, and idle behavior;
- models represent geometry and the skeleton;
- `RagdollCharacter` owns the Canvas 2D lifecycle. Its renderer draws the body, head and shared facial features from the same controller snapshot. Still previews skip the animation loop.
- `/variants` exposes the built-in character catalog without React. Lumen derives its storage and IPC allowlist from this catalog.
- state and events are framework-local;
- themes and variants are registered through typed APIs;
- `/testing` exposes reusable clocks, builders, and mocks.

React is a peer dependency so the host owns the React instance.

## Extension framework

The default entrypoint is React-free. It owns:

- extension and tool contracts;
- lifecycle and transactional registration;
- capability indexes for tools, services, state channels, slots, conversation views, and references;
- host capability contracts;
- config and OAuth schemas;
- serializable slot state.

Services are an in-process contribution type with no first-party users. First-party
packages contribute tools, slots, state channels, conversation views and
references. See [extensions in the conversation](docs/extension-conversation.md).

Runtime-specific features are separate entrypoints:

- `/loader` loads packages through injected filesystem and import adapters;
- `/slots` is an explicit React-free state entrypoint;
- `/ui` contains React components and hooks.

### Registration lifecycle

```text
validate manifest
  -> verify required host capabilities
  -> activate extension
  -> validate contribution and conflicts
  -> attach indexes
  -> publish registration events
```

If activation or validation fails, the registry disposes the partial contribution and deactivates the extension. During unregister, indexes are detached before removal events and cleanup.

### Host boundary

`ExtensionHostEnvironment` is the only route from an extension into its host. A host must both list a capability in `capabilities` and provide the matching implementation field. Host capabilities include the following.

- storage
- logger
- timers
- scheduler
- IPC
- notifications
- config
- OAuth
- conversationEvents
- lifecycle, power, appWindow and connectivity through [host context](docs/host-context.md)

Optional capabilities are metadata: the loader requires the package and runtime optional lists to match exactly. The registry does not fail activation when an optional capability is absent; Lumen grants an optional capability only when the extension asked for it and the backing service exists.

An extension declares required and optional host capabilities in both its runtime manifest and package metadata. The loader requires those lists to be identical before registration; it does not merge them.

Host storage reads return `unknown`; each extension validates its own persisted state before loading it into domain objects. Lumen serializes mutations per extension, snapshots JSON values at the write boundary, and atomically replaces private storage files. Missing keys return `undefined`; malformed documents fail without resetting stored data.

### Package loading

The loader has no filesystem dependency. Its host supplies:

- search roots;
- `readFile`, `readDirectory`, and `pathExists`;
- optional module import behavior;
- a static or per-extension host environment.

The loader resolves package exports, constructs the extension by calling `createExtension(config?)`, registers it, and verifies that package-declared capability types match the actual contribution. A mismatch is rolled back. The loader does not accept a bare extension object; register those through the registry.

### Tool activity

The optional `dailyActivity` host capability connects local companions. Lumen grants required features and verified Vokality marketplace packages individual roles in `DailyActivityService`. Producers publish short summaries or opaque completion IDs. Daily briefing reads summaries, and Garden sees only the sky and completion events. Disabling a producer revokes its grant and removes its current summary. No extension imports a sibling, reads another extension’s files or starts a model turn to synchronize these cards.

The agent tracks foreground work by execution ID. The registry resolves extension labels and icons separately from the model tool definitions. Lumen delivers the current activity through typed IPC. Canvas and grid edits travel with their slot snapshots, independently of invocation timing. See [extension activity](docs/extension-activity.md) for ownership, cancellation and rendering rules.

### UI slots and IPC

All panel kinds share `PanelFrame`: fixed identity/status/progress in the header, bounded content, and host-rendered controls. Scene panels show the selected subject’s action in the illustration. Other panels use the fixed footer. The host supplies card bounds and avatar space; the shared renderer owns sizing and scrolling. See [extension card layout](docs/extension-card-layout.md) for region and authoring rules.

Extensions contribute React-free observable slot state. The shared [slot action contract](packages/ragdoll-extensions/src/slot-actions.ts) owns callback hydration, request validation and dispatch for list, grid, cards, canvas, document and form panels. Only data crosses IPC. Each action resolves against the current visible slot and its owning section or answer attempt.

Lumen binds each read, update and action to a slot ID and a registry instance ID. Replacing an extension invalidates controls from the prior registration. A failed card read leaves other cards subscribed and the next valid update restores the affected card. Unrelated registrations reuse live stores.

### Event naming

Event names identify their boundary:

- in-process lifecycle events use `scope:event` (for example, `task:added`);
- persisted extension conversation events use `domain.event` (for example, `timer.completed`);
- Electron IPC channels use `namespace:operation` and are declared once in `IPC_CHANNELS`.

Conversation-event input is validated at the host boundary before it is persisted. Lumen enforces the `domain.event` type pattern exported as `CONVERSATION_EVENT_TYPE_PATTERN`. IPC producers and consumers share the same channel constants. Host `ipc` topics are owner-scoped: an extension may use `extension-tool:<id>` or topics prefixed with `<id>:`.

## Application composition

### Chat

Lumen has two composition roots. [`LumenApplication`](apps/chat/electron/lumen-application.ts) builds the main process services. [`createRendererServices`](apps/chat/src/application/renderer-services.ts) supplies React with services backed by the isolated preload API.

```mermaid
flowchart LR
  Screens[Setup, chat and settings] --> Renderer[Renderer services]
  Renderer -->|window.electronAPI| Bridge[Sandboxed preload]
  Bridge -->|invoke| IPC[Authorized IPC handlers]
  IPC --> Turns[ChatApplicationService]
  IPC --> Host[Settings, credentials and extension operations]
  Turns --> Agent[ProviderAgentFactory and PersonalAgent]
  Agent --> Models[Provider sessions and search]
  Agent --> Tools[Memory, MCP and extension tools]
  Tools --> Extensions[ExtensionManager]
  Extensions -->|conversation events| Events[ConversationEventService]
  Events -->|schedule| Turns
  Turns --> Storage[StorageRepository]
  Events --> Storage
  Host --> Storage
  Turns -->|messages and stream| Bridge
  Extensions -->|serialized slots and views| Bridge
  Agent -->|tool with an app| Apps[ConversationAppService]
  Apps -->|sandboxed page| Frames[App frames]
  Frames -->|MCP Apps messages| Renderer
```

#### Process boundaries

- [`shared/`](apps/chat/shared) contains browser-safe data contracts and validation schemas grouped by feature. [`ipc.ts`](apps/chat/shared/ipc.ts) pairs each `ElectronAPI` method with its stable wire name. All imports there are type-only. Request argument lists, handler results and event payloads derive from this contract.
- [`preload.ts`](apps/chat/electron/preload.ts) exposes named methods, strips Electron event objects and returns a disposer per subscription. [`IpcRegistrar`](apps/chat/electron/ipc/registrar.ts) checks the sender before dispatch. Handlers validate untrusted arguments before invoking services. Shutdown removes handlers immediately and waits for admitted operations.
- The React renderer subscribes to application snapshots. Components never read credentials or storage directly. The main process owns windows, filesystem access, encryption, OAuth callbacks, external navigation and notifications.

#### Conversation lifecycle

[`ChatApplicationService`](apps/chat/electron/services/chat-application-service.ts) serializes user turns, clears and event work. A user message is saved before inference. Each assistant message keeps its ID across streaming and storage, including a separate acknowledgment before a tool call. The renderer replaces a live bubble when the saved message arrives. Cancellation preserves partial text.

A tool can wait for the user. The question is saved with its execution, the turn ends, and the answer resumes the same call, including after a restart. A new message closes open questions. See [extensions in the conversation](docs/extension-conversation.md) for the contracts and data flow.

Extension events, check-ins and [scheduled actions](docs/conversation-events.md#scheduled-actions) persist their trigger and pending job together. A new scheduling request during the last storage read causes another scan before the worker goes idle. Failed jobs stay pending for a later batch. Shutdown stops accepting turns, interrupts the active turn and waits for outstanding work before unloading extensions.

[`projectVisibleConversation`](apps/chat/electron/domain/conversation.ts) selects the latest 100 messages, views and questions, normalizes legacy citations and omits other tool executions and event records. The full history remains available to the agent. The renderer counts a live reply within the same limit.

#### Extensions and connections

`ExtensionManager` composes the registry, package loader, per-extension capabilities and slot subscriptions. The Electron adapter checks the registration before passing a validated action to the framework. GitHub-installed tarballs are checked against the GitHub asset SHA-256 digest when available, then against package identity and semver.

`ExtensionCatalog` verifies the [signed marketplace feed](https://github.com/Vokality/lumen-market-place) in the main process. Discover sends an ID and SHA-256 selection back through typed IPC. The installer resolves the selection again, verifies compatibility, hashes the archive and compares its manifest to the reviewed listing. The installed registry preserves the source through restarts and rollbacks. Direct GitHub installations use their own release channel and cannot claim a reserved Vokality ID.

Character, Task Manager, Working List and Notes are built in. On first launch, `installMarketplaceDefaults` uses the signed snapshot and release archives in `apps/chat/assets/marketplace` for the eight preinstalled extensions. It preserves storage-only directories from earlier versions, honors saved disabled IDs and skips previously removed or installed packages. Current marketplace updates always require the signed feed. See [distribution and maintenance](docs/site/extensions/distribution.md).

MCP connections have their own credentials, session lifecycle and agent access policy. Only the client that owns the current session may change its status after a tool failure. Tools that can change something ask for approval. A tool can also open its server’s app in the conversation. Each app runs in a sandboxed frame with its own `lumen-app://` origin and content policy. See [Connections](docs/connections.md).

### Model providers

Lumen composes a small `ModelProvider` facade for OpenAI and Grok. Each provider owns response sessions, key validation, model metadata, and hosted search. The shared agent owns tool execution, durable history, memory, and event decisions; it has no SDK types. `ProviderAgentFactory` snapshots the selected provider and encrypted credential once per turn so search and memory summaries use the same provider. Protocol output and encrypted reasoning stay inside the response session. See [Model providers](docs/model-providers.md) for the contract, storage migration, and adding adapters.

## Monorepo build

The root Bun workspace uses one lockfile and a dependency catalog. Build order is explicit:

1. character and extension framework libraries;
2. first-party extension packages;
3. example extension;
4. applications.

Each workspace cleans only its own output before compilation, preventing deleted source files from surviving in publish artifacts.

Lumen development uses `Bun.build` for executable workspace modules and Electron bundles, and `Bun.serve` with HTML imports for renderer hot reload. The launcher owns both the server and Electron process and stops the server when Electron exits. Development builds omit declarations; normal library builds and type checks generate and validate the public declarations before publishing.

Production renderer builds use Bun's HTML bundler with relative asset URLs for Electron's `file://` loading. Browser regressions bundle their HTML and adjacent module files with Bun, serve only the generated fixtures on an ephemeral loopback port, and run Electron with an isolated profile. The production renderer is also exercised through the real preload and host.

Documentation uses `Bun.markdown`, `HTMLRewriter`, `Bun.build`, and `Bun.serve`. The static build validates page, asset, and fragment links before writing `docs/site/dist`; GitHub Pages serves that output at `/ragdoll/`. Development output is isolated in `docs/site/.dev`.

`scripts/verify-architecture.ts` (run by `bun run typecheck`) checks source imports and `package.json` dependency graphs for the rules above. It skips test files, does not prove `serializeSlotState` behavior, and does not inspect Electron IPC runtime wiring beyond channel-name literals in `apps/chat`.
