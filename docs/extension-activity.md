# How extensions show work in Lumen

An activity answers “What is my character doing?” A panel change answers “What just changed here?” They have different lifetimes. A web search can take seconds and produce no card update. Canvas can save a hundred shapes in one write. A timer can keep running long after the call that started it.

## Data ownership

| Fact                                            | Owner                                   | Lifetime                 | Consumer               |
| ----------------------------------------------- | --------------------------------------- | ------------------------ | ---------------------- |
| Tool identity, optional activity label and slot | Extension registry or host tool adapter | Registration             | Agent dispatcher       |
| Foreground execution ID and resolved activity   | Lumen main process                      | One user tool invocation | Portrait overlay       |
| Current content, status and measured progress   | Extension slot                          | Until the next snapshot  | Panel renderer         |
| Revision and ordered IDs affected by an edit    | Extension slot projection               | Current snapshot only    | Mounted panel renderer |

```mermaid
flowchart LR
  Registry[Registered tool metadata] --> Dispatch[Agent tool dispatch]
  Web[Host tool adapter] --> Dispatch
  Dispatch --> Activity[Current foreground activity]
  Activity -->|snapshot and changes| Portrait[Character overlay]
  Dispatch --> Handler[Tool handler]
  Handler -->|commit| Slot[Slot state and optional change]
  Slot -->|serializeSlotState| Panel[Shared panel renderer]
```

The agent already serializes tools and records execution IDs. Use that ID to clear only the invocation that started the activity. Keep display data out of model definitions, provider adapters, execution history and stored documents. An animation never issues an action, opens a card or delays a tool result.

## Extension author contract

- Omit `ExtensionTool.activity` to use the extension name and its sole slot icon. With zero or multiple slots, the host uses a generic icon. A tool can opt out with `false` or supply a short, static present-tense label and an optional owned slot ID, for example `activity: { label: "Checking forecasts", slotId: "weather.week" }`. The registry checks ownership at registration. The slot selects an icon and confers no control over navigation.
- Publish `change: { revision, ids }` with a canvas or grid snapshot to identify affected elements or cells in display order. Use stable IDs and advance the revision on each edit. Omit the hint for resets, restores and undo. The complete snapshot must work without the hint. Hosts can ignore motion entirely.
- For a long call, use `context.reportProgress({ current, total, label })`. Lumen shows it with the activity while the call runs.
- Pass `context.signal` to requests and check it in long loops. It aborts when the user presses Stop. Work that already happened stays done, so return what finished.
- For work that continues independently, publish actual state through the existing `PanelFrame.status` and `progress` fields. A background timer belongs in its card. An extension never supplies animation code, markup, frame timings, raw arguments or tool results to the activity channel.

## Interaction rules

| Situation                                                                   | What the user sees                                                                                                                                                     |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search or slow extension call                                               | A small animated globe or slot icon beside the character. A compact badge fits the existing avatar inset when a card is open. A polite status announces the task once. |
| Immediate call, private memory update, character gesture or silent check-in | No transient loading flash. Card edits can still be visible.                                                                                                           |
| Tool ends, fails or the turn is cancelled                                   | The activity clears immediately. The existing conversation reports the outcome. Clearing a cue cannot imply that a remote operation was rolled back.                   |
| Drawing while Canvas is open                                                | Strokes trace in edit order. Filled shapes and text appear in place. The SVG export and undo controls use the complete committed drawing from the start.               |
| Move on a game board                                                        | Only the changed mark pops into place. Earlier marks and keyboard focus stay put.                                                                                      |
| Switch or reopen a card                                                     | Render the latest snapshot immediately. Skip missed changes and historical animation.                                                                                  |
| Reduced motion                                                              | Static activity and immediate panel updates, with the same labels and controls.                                                                                        |

The foreground indicator waits 150 ms before appearing. It has no artificial minimum duration. Subscribe before fetching the current activity on window creation so a late snapshot cannot resurrect a finished call. An abort clears even if a handler ignores its signal. A later execution supersedes an earlier one. Closing a card leaves execution alone.

A panel treats its first revision as the baseline. A new revision cancels unfinished motion and uses only IDs present in the new snapshot. The renderer bounds total playback time even for a 100-element Canvas edit. No intermediate snapshots or per-frame IPC are needed. A user who asks to watch a drawing should see the card open before editing starts. A closed card stays closed on subsequent updates.

## Adding another extension

A weather tool can point at its weekly forecast card and use a label while fetching data. Its grid can publish the IDs of changed days when the forecast arrives. A tool without a card gets the same lifecycle automatically. A new visual treatment belongs to the shared renderer for that panel kind. Lumen needs no extension ID checks, tool-name prefixes or per-extension IPC channels.

## Verification

Check a slow call, an immediate call, retries, abort before completion, a late completion and renderer reconnection. Exercise an extension with multiple slots, an invalid target and one with no UI. Check hydration, repeated snapshots, replacement edits, undo, export, reduced motion, compact windows and keyboard focus. Confirm that card changes and tool cues never remount the portrait or change conversation bounds.
