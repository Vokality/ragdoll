# Troubleshooting

Find help with installation, interrupted replies, missing cards and service connections. Check the relevant card or service before repeating an action that may have completed.

## Lumen doesn't launch

If you installed Lumen from [GitHub Releases](https://github.com/Vokality/ragdoll/releases/latest), check the [file for your operating system and processor](./getting-started.md#install-and-launch). On macOS, open Lumen from Applications after copying it from the disk image. On Linux, check that your AppImage has permission to run.

If you’re building from source, run `bun install --frozen-lockfile` and then `bun run dev:chat`. Startup builds the shared packages and the Electron bundle before opening the window. If a build step fails, startup stops there instead of launching an old bundle, and the terminal shows the error to fix.

## The development window is blank

Check that the renderer is being served at `http://localhost:5173`. If you changed the main process, the preload script, a shared package, or a dependency, stop `bun run dev:chat` and start it again. Renderer-only edits hot-reload without a restart.

Opening the renderer URL in a browser won't work as a substitute. Use the Electron window.

## Secure credential storage is unavailable

Lumen needs a working OS credential store. In Cursor Cloud, launch with the [headless launcher](./getting-started.md#cursor-cloud), which sets up a keyring and graphics for the VM.

## The key was accepted but chat fails

Setup checks that the API key is valid, not that it can use Lumen's model. Read the error shown in chat and check Settings → AI provider. The models Lumen uses are listed under [Requirements](./getting-started.md#requirements) and defined in `apps/chat/electron/services/provider-catalog.ts`.

## A reply was interrupted

When **Offline** appears, wait for the network to return. If you see **Retry reply**, your message was saved. Select it to resume the conversation. If Lumen asks you to check what changed, inspect the relevant card or connected service before repeating the action. A tool may already have finished.

## The weather looks out of date

Weather keeps the last reading when offline. Check the city and local timestamp, then use **Refresh** when connected. Automatic updates pause on metered connections and in power saver mode. They run less often on battery and wait for focus when alerts are off.

## A reminder didn’t arrive

Check that the companion is on in **Settings → Extensions → Features**, enable its reminder in the card and allow system notifications for Lumen. Leave Lumen running. Habits only sends a reminder when a habit is due.

## A connection won't connect

Make sure the URL is the service's Streamable HTTP MCP endpoint. A homepage or a legacy SSE URL won't work. Public endpoints must use HTTPS; plain HTTP only works for local servers. Lumen rejects URLs that contain a query string, embedded credentials, or a fragment.

For OAuth problems, check the provider's client settings, the registered redirect URI, and whether the provider supports PKCE. Some providers need you to register a public client ID first. See [Authentication](./mcp/authentication.md).

## The agent can't use a connected service

Open Settings → Connections and check that agent access is on for that connection. If the sign-in expired or the connection dropped, reconnect it there.

## An extension won't install

The extension library installs from a GitHub release that has a Ragdoll extension archive attached. It can't install from repository source. Check the [distribution requirements](./extensions/distribution.md), the package manifest, and any missing configuration Lumen reports.

## A built-in extension is missing

Open **Settings → Extensions → Features** and check that the feature is on. If it says **Unable to start**, Lumen kept your saved data. Select **Retry**. The Extension library only lists packages you installed yourself. Once Lumen has loaded an extension's card, it also appears in the toolbar's Cards folder.

In development, creating or building a new extension package doesn't add it to Lumen. It needs an app dependency and an entry in the built-in catalog, followed by a restart of `bun run dev:chat`, which rebuilds the package and the Electron bundle that contains the catalog. See [testing a first-party package in Lumen](./extensions/first-extension.md#test-a-first-party-package-in-lumen).

If the extension is in the catalog but fails to activate, read the error in the terminal and check the extension's required host capabilities and configuration. Lumen refuses to activate an extension whose saved data doesn't match its schema. Leave that saved data in place while you look into the error.

## A card closed but its activity kept going

Closing a card hides it while the extension keeps running. To end a focus session, ask Lumen to stop the timer.
