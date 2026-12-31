# Getting started

Download the desktop app, connect a model provider and try your first request. You only need Git and Bun if you [run from source](#relaunching-and-development).

## Requirements

- A Mac, a Windows x64 PC or a Linux x64 desktop with a working OS credential store.
- An OpenAI API key with access to `gpt-6.3-astra` or an xAI key with access to `grok-4.6`.
- Internet access for model requests, web search and remote services.

You can switch providers later in **Settings → AI provider**.

## Install and launch

Open the [latest Lumen release](https://github.com/Vokality/ragdoll/releases/latest) and expand **Assets**. The version number changes with each release. Match the end of the filename to your computer.

### macOS

Check **Apple menu → About This Mac**. Choose `mac-arm64.dmg` for an Apple M-series chip or `mac-x64.dmg` for an Intel processor. Open the disk image, drag Lumen to Applications and launch it from there.

Both Mac builds are signed with Vokality’s Developer ID and notarized by Apple. The `.zip` files contain the same apps.

### Windows

Run `win-x64-setup.exe` to install Lumen or choose `win-x64-portable.exe` to run it directly. Windows builds are unsigned.

### Linux

Install `linux-amd64.deb` on Debian-based systems. For the standalone version, mark `linux-x86_64.AppImage` executable in your file manager and open it.

## Update Lumen

Starting with 0.1.25, Lumen checks GitHub Releases when it opens and every six hours while it’s running. A dot on Settings means an update is available. Open **Settings** to see your version or choose **Check for updates**. If you use 0.1.24 or earlier, install the [latest release](https://github.com/Vokality/ragdoll/releases/latest) once to get the updater.

On macOS, Windows installed with `setup.exe` and Linux AppImage, Lumen downloads the update in the background and installs it when you quit. To use it right away, save any drafts and choose **Restart and update**. On Mac, use **Quit Lumen** or press ⌘Q to quit. Closing the window leaves Lumen running.

Windows portable and Debian users see **View downloads**. Quit Lumen before replacing the portable executable or installing the new `.deb` with your package manager. The `.yml` and `.blockmap` files on GitHub are for the updater.

If a check or download fails, your installed version stays in place. Check your connection and choose **Try again** in Settings.

## Add your API key

1. On the setup screen, pick OpenAI or Grok. Each option links to the provider's key page.
2. Paste your key and select **Start chatting**.
3. When setup finishes, the chat composer appears.

Lumen checks the key and stores it encrypted with Electron's OS-backed credential storage, so you don't need a `.env` file. The check only confirms the key is valid. If your first message fails, read the error in chat and confirm the key's account can use the model listed above.

<img class="app-shot" src="./public/screenshots/lumen-setup.png" width="450" height="720" alt="Lumen’s first launch with the provider menu and an empty API key field.">

## Your first conversation

Lumen introduces itself and asks what to call you. It saves the name to a local profile. You can skip the question.

The suggestion chips start a plan for the day, a focus session, or a conversation to think something through. None of them runs until you pick it. Try this request.

> Show my to-do list and add "Plan the weekend."

The agent opens the tasks card and adds the item, using one tool for each step. From there you can click around in the card or keep typing. Say "Close the card" to go back to the full-size character.

Next, read about [the other built-in features](./using-lumen.md) or [connect an MCP service](./mcp/index.md).

## Relaunching and development

Open the installed app again to pick up where you left off. Lumen stores conversations, settings and extension data locally.

To build from source, install Git and Bun 1.5.0, then run these commands in a terminal.

```bash
git clone https://github.com/Vokality/ragdoll.git
cd ragdoll
bun install --frozen-lockfile
bun run dev:chat
```

`dev:chat` builds the shared packages and the Electron main process, serves the renderer at `http://localhost:5173`, and opens the Lumen window. Leave the terminal running.

Work in the Electron window. The renderer URL also loads in a browser, but credentials, storage, and tools live in Electron's main process, so the browser tab can't do anything useful.

Renderer changes hot-reload. Changes to the main process, the preload script, or a shared package need a restart: stop the running `dev:chat` and start it again. Startup rebuilds the shared packages and the Electron bundle, including any newly registered built-in extension. Only run one `dev:chat` at a time.

## Cursor Cloud

In Cursor Cloud, skip `dev:chat` and run these two scripts in separate terminals after installing and building:

```bash
bash .cursor/start-lumen-renderer.sh
```

```bash
bash .cursor/run-lumen-headless.sh
```

The headless launcher sets up a keyring and software rendering for the cloud VM. A plain Electron launch there either hangs on a keyring password prompt or fails to draw the character.
