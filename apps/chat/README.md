# Lumen

Lumen is the Electron app in the [Ragdoll monorepo](../../README.md). It hosts five animated characters, streaming chat, eleven interactive cards, web search and MCP connections. The workspace package is `lumen`.

[Download the desktop app](https://github.com/Vokality/ragdoll/releases/latest) or follow the [installation guide](https://vokality.github.io/ragdoll/getting-started.html). For examples of cards, reminders and features you can switch off, see [How to use Lumen](../../docs/site/using-lumen.md).

## Run locally

From the repository root, with Bun 1.5.0 installed:

```bash
bun install --frozen-lockfile
bun run dev:chat
```

`dev:chat` uses Bun to rebuild shared runtime modules and the Electron main process, then starts Bun’s renderer server on `http://localhost:5173` and launches Electron. Keep it running while using the desktop app. A browser tab alone does not provide the Electron APIs Lumen needs.

On first launch, choose OpenAI or Grok and enter that provider’s API key. No repository `.env` file is needed. The provider catalog uses `gpt-6.3-astra` and `grok-4.6` with low reasoning. The key must have access to its model; setup’s key validation does not guarantee model access. See [Model providers](../../docs/model-providers.md).

## Settings

- **AI provider:** switch between OpenAI and Grok, reuse saved keys, or replace/remove a provider’s key.
- Use [Connections](../../docs/connections.md) for MCP servers over Streamable HTTP and local commands over stdio. Browse featured services, search GitHub’s MCP registry or enter a custom server. Connect and grant agent access separately.
- In **Appearance**, choose Pixel, Milo, Zia, Dr. Pip or Maple. Try Wink, Talk, Nod or Shake in the preview and pick a color theme.
- **Features:** enable or disable installed extensions and retry failed starts.
- **Integrations:** configure installed extensions that require settings or sign-in.
- **Extension library:** browse reviewed [marketplace listings](https://github.com/Vokality/lumen-market-place), manage installed extensions and updates, or test a direct GitHub release. See [submission instructions](../../docs/site/extensions/distribution.md).
- **Chat data** clears the conversation and its recorded execution history.
- **Check for updates** shows the installed Lumen version and checks GitHub Releases. See [Update Lumen](../../docs/site/getting-started.md#update-lumen) for each distribution.

Click the character in chat or focus it and press Space to see it wink or nod. This stays on your device and sends no message. Use **Jump to latest** after scrolling up to read older replies.

In chat, Enter sends, Shift+Enter inserts a newline, and Cmd/Ctrl+K focuses the composer. The stop button cancels the current response. A completed remote action is not undone by cancelling its follow-up reply.

## Working on the app

Packaged builds use [electron-updater](https://www.electron.build/docs/features/auto-update/) in the main process. The GitHub provider in `electron-builder.json` generates `app-update.yml` inside the app. The release workflow checks the generated `latest*.yml` manifests against the version and the SHA-512 of each referenced installer. Publish the manifests and block maps alongside the installers. Keep the macOS ZIP targets for both architectures and the Windows NSIS target.

Development runs make no app update requests. To test an upgrade, use an older packaged build with updater support in an isolated profile. Check that Settings shows the new release, quit or choose **Restart and update**, then confirm the new version and saved conversation after relaunch. On macOS use a signed build in a writable location.

Renderer changes reload through Bun’s hot reload. After changing main-process, preload, or shared-package code, stop the development command and restart it from the repository root. Startup rebuilds the libraries and Electron bundle so newly added extensions are included:

```bash
bun run dev:chat
```

For a complete Lumen build after shared packages are available:

```bash
bun run --filter lumen build
```

Development startup skips TypeScript declaration generation. Run type checks separately; for standalone builds or package tests, rebuild shared libraries and declarations with `bun run build:libraries`. Each package cleans only its own generated output.

Focused checks:

```bash
bun run --filter lumen test
bun run --filter lumen typecheck
bun run --filter lumen lint
bun run --filter lumen test:browser
```

See [CONTRIBUTING.md](../../CONTRIBUTING.md) for repository-wide checks.

### Cursor Cloud

Use two terminals after installation and building:

```bash
bash .cursor/start-lumen-renderer.sh
```

```bash
bash .cursor/run-lumen-headless.sh
```

The second script launches Electron with the cloud VM's keyring and software-rendering setup. Do not replace it with a plain Electron launch in that environment. Details are in [AGENTS.md](../../AGENTS.md#cursor-cloud-specific-instructions).

### Startup troubleshooting

- **Missing newly added extensions:** stop the previous development command and run `bun run dev:chat`; it rebuilds shared packages and the Electron bundle before launching. Check the terminal for build errors.
- **Blank window or renderer unavailable:** confirm the Bun renderer server is running on port 5173. After changing dependencies, restart the development command.
- **“Secure credential storage is unavailable”:** Lumen requires working OS credential storage. In Cursor Cloud, use the headless launcher above.
- **Key accepted but a model request fails:** check access to the model configured in `main-process-config.ts`, along with the request error shown in chat.

## Architecture

The renderer owns presentation. Electron's main process owns credentials, storage, the Responses agent loop, MCP clients, and extension lifecycle. Typed IPC contracts live in [`shared/ipc.ts`](shared/ipc.ts). See [Chat architecture](../../ARCHITECTURE.md#chat) for process boundaries, ownership and message flow.

Lumen implements `ExtensionHostEnvironment`, injecting storage, IPC, notifications, config, OAuth, conversation events, timers, and a cooperative scheduler. Shared extensions do not import Electron or app implementations. Each installed extension runs in its own sandboxed process; see [extension isolation](../../ARCHITECTURE.md#extension-isolation). Connections have their own identity and lifecycle, independent of extensions and card visibility.

User and assistant messages render Markdown. Search citations remain separate pills. Tool calls and outcomes are saved alongside conversation history; the model can use multiple tool rounds and emit separate progress and final messages. Progress is model-authored and optional for longer work.

- [Architecture and package boundaries](../../ARCHITECTURE.md)
- [Connections and MCP authentication](../../docs/connections.md)
- [Conversation events and execution history](../../docs/conversation-events.md)
- [Web search and citations](../../docs/internet-access.md)
- [Extension host OAuth](../../docs/extension-host-oauth.md)
