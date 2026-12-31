# Troubleshooting

Find help with installation, interrupted replies, missing cards and service connections. Check the relevant card or service before repeating an action that may have completed.

## Lumen doesn't launch

If you installed Lumen from [GitHub Releases](https://github.com/Vokality/ragdoll/releases/latest), check the [file for your operating system and processor](./getting-started.md#install-and-launch). On macOS, open Lumen from Applications after copying it from the disk image. On Linux, check that your AppImage has permission to run.

If you’re building from source, run `bun install --frozen-lockfile` and then `bun run dev:chat`. Startup builds the shared packages and the Electron bundle before opening the window. If a build step fails, startup stops there instead of launching an old bundle, and the terminal shows the error to fix.

## The development window is blank

Check that the renderer is being served at `http://localhost:5173`. If you changed the main process, the preload script, a shared package, or a dependency, stop `bun run dev:chat` and start it again. Renderer-only edits hot-reload without a restart.

Opening the renderer URL in a browser won't work as a substitute. Use the Electron window.

## Secure credential storage is unavailable

Lumen encrypts API keys and sign-ins with your computer’s own credential store, such as Keychain on a Mac. If your computer asked whether Lumen may use it and you refused, quit Lumen, open it again and allow access. Keys you saved before still work then.

On Linux, Lumen needs a running keyring, such as GNOME Keyring. In Cursor Cloud, launch with the [headless launcher](./getting-started.md#cursor-cloud), which sets up a keyring and graphics for the VM.

## The key was accepted but chat fails

Setup checks that the API key is valid, not that it can use Lumen's model. Read the error shown in chat and check Settings → AI provider. The models Lumen uses are listed under [Requirements](./getting-started.md#requirements) and defined in `apps/chat/electron/services/provider-catalog.ts`.

## A reply was interrupted

When **Offline** appears, wait for the network to return. If you see **Retry reply**, your message was saved. Select it to resume the conversation. If Lumen asks you to check what changed, inspect the relevant card or connected service before repeating the action. A tool may already have finished.

## The weather looks out of date

Weather keeps the last reading when offline. Check the city and local timestamp, then use **Refresh** when connected. Automatic updates pause on metered connections and in power saver mode. They run less often on battery and wait for focus when alerts are off.

## A reminder didn’t arrive

If your computer blocks a notification, Lumen shows a message at the top of the window the next time you look. Allow Lumen in your computer’s notification settings and leave it running. For a task, select it on the Tasks card to check the date and time.

For Habits and Daily briefing, check that the companion is on in **Settings → Extensions → Features** and enable its reminder in the card. Habits only sends a reminder when a habit is due.

## Lumen didn’t do something it scheduled

Open **Settings → Scheduled**. An action marked **Due** is waiting for Lumen to come online or for the reply in progress to finish. If the chat says Lumen couldn’t finish, check your API key and connection, then choose **Try again**.

If Lumen says it stopped partway through and won’t repeat the action, a tool may already have changed something. Check the result, then ask Lumen to do the rest.

An action that isn’t listed has finished, was cancelled or was never saved. Lumen confirms the time when it saves one.

## A service is missing from the marketplace

Press **Search** to check the GitHub MCP Registry. Lumen filters out local packages, SSE-only servers and services requiring unsupported headers. A listed service may still require additional account setup. You can enter a URL or local command under [Add your own](./mcp/index.md#custom-servers).

## A connection won't connect

For **A program on this computer** (stdio), check that the executable is installed. Try its full path, check the working directory and enter each argument on a separate line. If you changed the command, re-enter any required environment variables and review the command when you connect.

For **A web address** (Streamable HTTP), enter the service’s MCP endpoint. A homepage or a legacy SSE URL won't work. Public endpoints must use HTTPS. Plain HTTP only works for local servers. Lumen rejects URLs that contain a query string, embedded credentials, or a fragment.

For OAuth problems, check the provider's client settings, the registered redirect URI, and whether the provider supports PKCE. Some providers need you to register a public client ID first. See [Authentication](./mcp/authentication.md).

## The agent can't use a connected service

Open Settings → Connections and check that agent access is on for that connection. If the sign-in expired, choose **Sign in** there. Lumen reconnects a dropped connection the next time it uses it, so ask again once the service is back.

## An extension won't install

If Discover cannot verify the marketplace, try again when online. Installed packages keep working. If the listing changed during installation, refresh the catalog and review the new release. If verification still fails, contact the publisher. Avoid bypassing a failed review by installing the same archive directly.

**Install from GitHub** needs a public release with a Ragdoll archive attached. Check the [distribution requirements](./extensions/distribution.md), the package manifest and any missing configuration Lumen reports. A direct install is visible on your device. Public discovery requires a merged listing in the [marketplace repository](https://github.com/Vokality/lumen-market-place).

## An extension keeps stopping

When an extension crashes or stops responding, Lumen starts it again and the rest of the app keeps working. After three restarts in five minutes Lumen leaves it off and shows a message. Its saved data is kept. Go to **Settings → Extensions → Features** and select **Retry**, or look for a newer version under **Extension library → Updates**.

## Lumen can’t read its saved data

If the saved file is damaged, Lumen asks at startup whether to quit or start with nothing saved. Nothing is deleted. If you start fresh, the damaged file and your attachments stay in Lumen’s data folder, with `unreadable` and a number in their names. If you have a backup, quit and restore `chat-storage.json` first.

## An extension is missing

Check **Settings → Extensions → Extension library → Installed**. Turn on the extension or select **Retry** if it failed to start. Check **Integrations** for required settings. If you removed the extension, reinstall it from **Discover**. Removing a package also removes its local storage, so avoid using removal to fix a startup error.

If you submitted an extension, check the [catalog workflow](https://github.com/Vokality/lumen-market-place/actions/workflows/catalog.yml) for your merge commit. Wait for publication and GitHub cache refresh, then choose **Refresh list** in Discover. A GitHub release by itself does not publish a listing.

## A card closed but its activity kept going

Closing a card hides it while the extension keeps running. To end a focus session, ask Lumen to stop the timer.
