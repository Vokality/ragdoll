# Cards and host capabilities

Describe what your card displays and how it responds to user actions. Lumen handles layout, sends actions back to your extension and supplies the device signals you request.

## Panel regions

| Region | What to include |
| --- | --- |
| Identity | Keep `PanelFrame.title` stable. The host leaves room for the avatar and close button. |
| State | Use `status` and `progress` for changing information. |
| Content | Choose a list, grid, study card, canvas, scene, document or form to fit the data. |
| Controls | Keep labels short in `PanelFrame.actions` and use `answerInput` for study questions. The footer stays visible while content scrolls. |

Lists fit collections that grow. Grids fit fixed-size boards. Study cards have a front and a revealed side, plus answer or rating controls. A canvas panel holds a `CanvasDocument` of typed rectangles, ellipses, paths, and text; it never holds raw SVG. A document panel shows a long plain-text body that scrolls. A form collects up to 12 answers and sends your `onSubmit` values that match its fields.

The [panel contract](https://github.com/Vokality/ragdoll/blob/main/docs/extension-card-layout.md) and the [first-party extensions](https://github.com/Vokality/ragdoll/tree/main/packages) have complete examples.

## State and action routing

Slots hold React-free observable state. Before a slot crosses Electron IPC, Lumen runs `serializeSlotState` on it. That strips the callbacks and records which actions are available as `canClick`, `canToggle`, and `canSubmit`. When the user clicks, the renderer sends an action descriptor back, and the host routes it to the callback that owns it.

Don't send functions over IPC, don't build a second routing path for actions, and don't assume the panel is as big as the window. Domain state belongs in the extension; layout belongs to the shared renderer.

An action ID has to name the thing it acts on. Notes gives the selected note's Delete button the ID `delete:<noteId>`. If the selection changes while a click is still on its way to the host, the host rejects the stale ID and the newly selected note survives. Keep an ID the same for as long as it points at the same target.

## Document cards and persistence

For long text, use a `document` panel with a `title`, a plain-text `body`, and optional footer `actions`. The renderer keeps line breaks and keeps the controls on screen while the body scrolls. Any markup in the body is shown as literal text.

Notes validates its `{ notes }` document and saves it through host storage before it updates the slot. Which note is open is view state that lives only at runtime, so opening a note or going back to the list doesn't write to storage. Writing or selecting a note updates the `notes.main` slot without opening the card. `notes_open` also shows the note [in the conversation](./conversation.md#show-a-panel-in-the-chat).

## Card visibility belongs to Lumen

The agent shows and hides cards with `lumen_list_cards`, `lumen_open_card`, and `lumen_close_card`, which are separate from any extension's actions. Once a slot is registered as visible, the agent can find it without the extension importing any app code.

Closing a card doesn't stop a timer or unload the extension. If the agent should be able to stop a timer or clear a drawing, give it a tool for that.

## Host capabilities

Declare required and optional host capabilities in both the package descriptor and the runtime factory, with identical lists. An `ExtensionHostEnvironment` advertises a capability only if it implements it.

Mark a capability required when the extension can't work without it. Check that an optional capability is present before using it. Credentials belong in host-owned configuration and OAuth services, never in extension storage or panel state.

For OAuth, declare the provider endpoints, the scopes, the configuration key for the public client ID, and PKCE support in the package metadata. Lumen handles checking that configuration is ready, the system-browser login, the loopback callback, token encryption, and refresh. See the [host OAuth contract](https://github.com/Vokality/ragdoll/blob/main/docs/extension-host-oauth.md).

## Device and window events

Request only the signals your extension needs. Mark them optional if the card can work without them.

| Signal | How to use it |
| --- | --- |
| `host.lifecycle` | Recompute elapsed time when `wakeSequence` changes. |
| `host.power` | Check `saver` separately from `source` before scheduling costly background work. |
| `host.appWindow` | Distinguish a visible window without focus from a hidden or closed window. |
| `host.connectivity` | Pause automatic remote refreshes offline and avoid large transfers on metered links. |

For example, a card that fetches forecasts can display its last saved data while offline. An available link still requires the forecast request to succeed. An absent capability means the host does not supply it. A field can also be `unknown` when a platform cannot read it.

```ts
import type { ExtensionHostEnvironment } from "@vokality/ragdoll-extensions";

function watchNetwork(host: ExtensionHostEnvironment, showOffline: (value: boolean) => void) {
  const signal = host.connectivity;
  showOffline(signal?.getSnapshot().link === "offline");
  return signal?.subscribe((current) => showOffline(current.link === "offline"));
}
```

Use the returned function during disposal. The registry also releases subscriptions on unload or failed activation. Never send a draft, repeat a write or start a conversation solely because the network came back.

## Limits for installed extensions

Lumen runs each installed extension in its own sandboxed process, apart from the app and other extensions. Everything that crosses the boundary must be plain data: tool arguments and results, panels, view parameters and saved state.

Extension code runs in a browser process, with the web features that JavaScript servers share too:

- Use `fetch`, `WebSocket`, `EventSource`, `crypto`, `URL`, streams, timers and text encoding. Node.js modules, `process`, `require` and Electron aren’t there, and an extension that imports one doesn’t start.
- Import your own files with relative paths and bundle everything else. The process can read only your package.
- Requests can go to public `https` and `wss` addresses. Lumen blocks `http`, this computer and the local network.
- Save state through `host.storage`. `localStorage` and `indexedDB` aren’t there.
- There is no page to draw in, so DOM features, canvas and workers aren’t there either. Cards and views are the only interface.
- Some libraries think they run in a web page because `document` exists, although it’s empty. The OpenAI SDK, for example, needs `dangerouslyAllowBrowser: true`.

| What | Limit |
| --- | --- |
| Memory | 256 MB for objects, 640 MB for the whole process |
| Messages to Lumen | 3,750 at once, then 750 every second |
| Size of those messages | 24 MB of JSON at once, then 6 MB every second, each up to 12 MB |
| Saved data | 10,000,000 characters of JSON |
| Lines in the log | 100 at once, then 10 every second |
| Changes to its settings and signing out | 60 at once, then one every second |
| Opening the sign-in page | 3 at once, then one every minute |
| Starting | 15 seconds |
| A tool call | 2 minutes without a progress report |
| A card action | 60 seconds |
| Cleaning up | 2 seconds |
| Not responding | 10 seconds |
| Events in the chat | 60 at once, then one every 10 seconds, each with 64,000 characters of JSON |
| Notifications | 5 at once, then one every 30 seconds |
| Text on a card | 4,000 characters each |
| Text in a badge | 24 characters |
| A document body | 200,000 characters |
| List or grid entries | 2,000 in each list or grid |
| Sections | 200 in a list |
| Buttons | 50 in the footer and in each section |

Lumen shortens text and lists that go over their limit and shows the rest of the card. Put what matters most first.

An extension that sends a lot doesn’t have to slow down by itself. Its messages wait and arrive in order. Log lines over the limit are left out, and calls to the host over their limit fail with a message that says why. Saved data over its limit stays as it was, and can still be made smaller.

If your extension crashes, runs out of memory or stops responding, Lumen starts it again from its saved data. After three restarts in five minutes it stays off until the user chooses **Retry**. Save state as it changes, because `dispose` doesn’t run after a crash. In a long calculation, pause every second or so with `await new Promise((resolve) => setTimeout(resolve))` so the extension can answer. Awaiting a value that is already there isn’t a pause. Lumen logs an error thrown outside a call, such as in a timer, and the extension keeps running.

Tool names starting with `lumen_` are reserved for Lumen. An extension that declares one doesn’t start, and Settings shows that it failed.

The sandbox protects Lumen and the user’s files. It doesn’t restrict which public servers an extension sends data to, so marketplace review still matters.

## Lifecycle and conversation context

Anything `createRuntime` creates should be released by the `dispose` callback on the contribution it returns. The factory also accepts `onDestroy` for lifecycle cleanup. Test unregistering and reloading the extension. Closing a card is not a cleanup signal.

To put extension activity into the agent's context, use the host's [conversation events](https://github.com/Vokality/ragdoll/blob/main/docs/conversation-events.md). Only report operations that finished and state that changed; never fake an assistant message or a success result.

To show panels in the chat, ask questions or offer items to attach, see [working inside the conversation](./conversation.md).

## List entry and illustrated scenes

A list can declare `entry` with a stable ID, a short submit label, a placeholder and a maximum of 100 characters. Implement `onSubmit` to validate and commit the value. The renderer disables repeated submissions, keeps input after failure and clears it on success. IPC sends `entry-submit` with the current entry ID. Keep descriptive errors safe to display.

Use the optional list `scene` for a decorative sky with a caption, as in Weather. For an interactive meadow choose a `scene` panel. Each subject has a stable ID, artwork, a label, a short description and an optional `actionId` that references one of the panel’s actions. The renderer shows the selected subject’s control inside the illustration. The counter stays visible and the question mark opens a short guide. Supply `change` to animate the subject that grew. The shared renderer honors `PanelMotion` and reduced motion.

Pass `resizable` to `InlineSlotPanel` when the host can give it more space. Style the parent using `data-expanded="true"` on the same inline panel. Keep the conversation and composer reachable. Escape dismisses an open guide, then restores the ordinary card size, then closes the card. The close button always closes the card. The fixture in `apps/chat/tests/app-layout.js` exercises planting, watering, resizing and draft preservation.

## Sharing daily activity

The optional `dailyActivity` capability supplies host-scoped operations. Check each operation before use. A producer can publish a validated `DailySummary` or clear it with `null`. Send an opaque `Milestone` ID only after the underlying change commits. A subscriber must release its subscription on disposal. Lumen reserves these grants for approved built-ins. Extensions still work without a feed.

Use `openLocalState` for validated local data and serialized updates. The host persists a new revision before observers see it. Close the store on disposal. `watchLocalTime` schedules local clock boundaries and recalculates them on wake.

For a time the user picks, store a `Schedule`: a local date, a time and an optional `daily`, `weekdays` or `weekly` repeat, validated by `scheduleSchema`. `occurrenceAfter` finds the next occurrence, `latestOccurrence` the one that most recently came due, and `describeOccurrence` gives text such as “tomorrow at 9:00 AM”. In a tool, add `SCHEDULE_PROPERTIES` to the parameters and pass the arguments to `settleSchedule`. It returns the schedule, a form that asks for a missing time, or an error when the time has passed. For “in 20 minutes” the agent passes `inMinutes`, and `settleSchedule` works out the clock time. `watchDeadline` calls your `claim` when a deadline passes, including one that passed during sleep or while the host was closed. Save what came due inside `claim`, then notify the user. The [Tasks package](https://github.com/Vokality/ragdoll/tree/main/packages/ragdoll-extension-tasks) uses all of these.
