<h1><img src="apps/chat/assets/icons/linux/128x128.png" alt="" width="48" align="absmiddle" /> Lumen</h1>

Lumen is a desktop AI assistant built on Ragdoll. Choose one of five animated characters, chat with OpenAI or Grok, and work with eleven interactive cards. Ask Lumen to plan a picnic, then check the forecast and tick off the packing list without leaving the conversation.

**[Download Lumen for macOS, Windows or Linux](https://github.com/Vokality/ragdoll/releases/latest)** · [Installation guide](https://vokality.github.io/ragdoll/getting-started.html) · [Documentation](https://vokality.github.io/ragdoll/)

On a Mac, choose the signed and notarized `mac-arm64.dmg` for Apple silicon or `mac-x64.dmg` for Intel. Chat requires your own OpenAI or xAI API key.

<p align="center">
  <img src="docs/site/public/screenshots/lumen-chat.png" alt="Pixel helps plan a picnic in Paris" width="31%" />
  <img src="docs/site/public/screenshots/lumen-tasks.png" alt="Milo shows a packing checklist above chat" width="31%" />
  <img src="docs/site/public/screenshots/lumen-garden.png" alt="Maple shows a violet one step away from blooming in the virtual garden" width="31%" />
</p>

## What you can do

- **Choose a character.** Try a wink, nod or head shake with Pixel, Milo, Zia, Dr. Pip or Maple in [Appearance](docs/site/using-lumen.md#choosing-a-character). Watch the character react as Lumen searches the web and uses tools.
- **Plan your day.** Bring tasks, habits, weather and garden progress together in a daily briefing. Review the suggested prompt before sending it. Each [companion](docs/site/using-lumen.md#optional-companions) has its own switch.
- **Work in cards.** Keep notes, manage a working list, run a focus timer, study flash cards or play tic-tac-toe. Enlarge a card for more room. Watch Canvas draw and export the result as SVG.
- **Research and take action.** Follow web citations back to their sources. Connect [MCP services](docs/site/mcp/index.md) and grant agent access separately for each connection.
- **Control what Lumen remembers.** Review saved preferences and optional check-ins in Settings → About you. Conversation and tool history are stored separately. [See what goes to your provider](docs/site/using-lumen.md#where-data-goes).

## Documentation

Read the [user guide](https://vokality.github.io/ragdoll/using-lumen.html) or [troubleshooting guide](https://vokality.github.io/ragdoll/troubleshooting.html). This monorepo contains the Electron app, the React character framework, the extension framework and first-party extensions. See [extension development](docs/site/extensions/index.md) and [documentation development](docs/README.md) to contribute.

## Get started from source

You need Git, Bun 1.5.0, a desktop environment that can run Electron with secure credential storage, and an OpenAI or xAI API key with access to the configured model. An internet connection is required for model requests and remote services.

```bash
git clone https://github.com/Vokality/ragdoll.git
cd ragdoll
bun install --frozen-lockfile
bun run dev:chat
```

`dev:chat` uses Bun to build the shared runtime modules and Electron main process before starting the Bun renderer on `http://localhost:5173` and the Lumen desktop window. Use the desktop window: the renderer relies on Electron for credentials, storage, and tools.

On first launch:

1. Choose OpenAI or Grok in the setup screen and enter that provider’s API key. Lumen validates it and stores it encrypted through the operating system's credential storage.
2. Lumen introduces itself in chat and asks what to call you. Tell it what you need, or choose a suggestion to try your first action.
3. Open **Settings** to change the character, manage features and connections, configure integrations, or install extensions.

OpenAI uses GPT-6.3 Astra and Grok uses Grok 4.6, both with low reasoning. Switch providers through Settings → AI provider. The [provider facade](docs/model-providers.md) keeps chat, extensions, and memory shared across providers. API keys are entered in the app, not a repository `.env` file.

### Try a few requests

- “Show my to-do list and add ‘Plan the weekend.’”
- “Start a 30-minute focus timer.”
- “Create five flash cards for basic Spanish greetings.”
- “Write a weekend itinerary as a note.”
- “Draw a simple house on the canvas.”
- “Search for a recent NASA update and summarize it.”
- “Close the card.”

The agent uses tools to perform actions; opening a card and changing its underlying data are separate operations. You can also interact with the cards directly.

## Add a connection

A **connection** links Lumen to an MCP server or service account. It is independent of installed extensions.

1. Open **Settings → Connections**. Choose **Add connection** if you already have a saved service.
2. Browse the featured MCP services or search the [GitHub MCP Registry](https://github.com/mcp). Use **Add your own** for an unlisted service or a local command.
3. For **A web address** (Streamable HTTP), check the address and choose browser sign-in (OAuth), an access token or no sign-in. For **A program on this computer** (stdio), enter the executable and one argument per line. Save the connection.
4. Select **Connect**, or **Sign in** if the service asks you to sign in again. OAuth opens your system browser. For a local command, review the program and arguments before allowing it to run with your permissions.
5. Turn on the connection's switch to allow the agent to use its tools.

Saving or connecting does not automatically grant agent access. Disabling stops access and keeps credentials. **Disconnect** also clears local credentials and permission to run the command. **Remove** deletes the connection. Enabled connections reconnect in the background on subsequent launches.

See [Connections](docs/connections.md) for authentication details, local command setup and the access model.

## Extensions and cards

Open **Settings → Extensions → Extension library** to browse, install and update extensions. The [Lumen marketplace](https://github.com/Vokality/lumen-market-place) supplies eight preinstalled extensions. You can turn them off, remove them or reinstall them later. Character, Task Manager, Working List and Notes are always available. See the [library guide](docs/site/using-lumen.md#extension-library).

Choose **Install from GitHub** to test a trusted release on your device. To make an extension discoverable, [submit its listing by pull request](https://github.com/Vokality/lumen-market-place#submit-an-extension). New versions also go through review.

To build an extension, start with [`examples/extension-weather`](examples/extension-weather). The host provides storage, configuration, OAuth, notifications and [typed device signals](docs/site/extensions/cards-and-host.md) for sleep and wake, power, focus and connectivity.

## Development

See the [Lumen design system](docs/lumen-ui.md) for shared controls and tokens. With `bun run dev:chat` running, open the [interactive gallery](http://localhost:5173/design-system).

Run commands from the repository root. The repository uses one `bun.lock` and pins Bun through `packageManager`.

| Command                                 | Purpose                                                                |
| --------------------------------------- | ---------------------------------------------------------------------- |
| `bun run build`                         | Build libraries, extensions, the example, and apps in dependency order |
| `bun run dev:chat`                      | Rebuild shared packages and Electron, then launch Lumen                |
| `bun run --filter lumen build:electron` | Rebuild main-process and preload code; restart Lumen afterward         |
| `bun run test`                          | Build libraries and run workspace tests                                |
| `bun run test:browser`                  | Run the Electron browser regression suite                              |
| `bun run typecheck`                     | Check architecture boundaries and workspace types                      |
| `bun run lint`                          | Lint the repository                                                    |
| `bun run verify:packages`               | Verify packed libraries and extensions in an isolated consumer         |

Renderer edits reload during development. After main-process, preload, or shared-package edits, stop the development command and restart it; startup rebuilds those packages before launching Electron. More details are in the [Lumen developer README](apps/chat/README.md) and [contributor guide](CONTRIBUTING.md).

### Cursor Cloud

After installation and building, run these in separate terminals instead of `dev:chat`:

```bash
bash .cursor/start-lumen-renderer.sh
```

```bash
bash .cursor/run-lumen-headless.sh
```

The headless launcher supplies the cloud VM's keyring and graphics setup. See the [cloud instructions](AGENTS.md#cursor-cloud-specific-instructions).

## Repository map

| Location                                                     | Role                                                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| [`apps/chat`](apps/chat)                                     | Lumen: Electron desktop app, agent runtime, settings, connections, and extension host |
| [`packages/ragdoll`](packages/ragdoll)                       | React and Canvas 2D character framework                                               |
| [`packages/ragdoll-extensions`](packages/ragdoll-extensions) | Extension contracts, registry, host adapters, serializable slot state, and React UI   |
| `packages/ragdoll-extension-*`                               | First-party extensions, including the [canvas](packages/ragdoll-extension-canvas)     |
| [`examples/extension-weather`](examples/extension-weather)   | Canonical extension package example                                                   |

The character framework does not depend on apps or extensions. Shared extensions depend on the extension framework, while apps supply platform services. See [Architecture](ARCHITECTURE.md) for package boundaries and [AGENTS.md](AGENTS.md) for engineering rules.

## Data and credentials

Conversations, settings, tool history, and extension data are stored locally. Model provider API keys and connection credentials are encrypted through Electron's `safeStorage`. Chat context and tool results are sent to the selected model provider to produce responses; enabled remote services receive their tool requests. Lumen is not an offline assistant.

Connection tokens stay in Electron's main process and are used by the MCP client, rather than included in model prompts or chat history. See [conversation events and history](docs/conversation-events.md), [internet access](docs/internet-access.md), and [host OAuth](docs/extension-host-oauth.md) for implementation details.

## License

MIT. See [LICENSE](LICENSE).
