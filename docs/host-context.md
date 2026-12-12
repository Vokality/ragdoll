# Device and window context

## Data ownership

One host owns the current readings. An extension declares each signal it uses in
both optional capability lists. Each signal has a synchronous, read-only
`getSnapshot()` and a `subscribe((current, previous) => …)` returning a disposer.
Read on activation. A subscription reports subsequent changes only. The host
commits all facts from one observation before notifying any listener. Raw
readings stay in memory and out of conversation history.

| Capability | Facts | What to do with them |
| --- | --- | --- |
| lifecycle | running or suspending, process-local wake sequence | Recompute deadlines on wake, including a wake without a suspend callback. Persist edits when made. |
| power | battery or external source, separate saver setting | Reduce optional motion and defer expensive work on saver. External power says nothing about battery charge. |
| appWindow | focus, visible, hidden or closed | Allow a visible background window to show progress quietly. A closed window can coexist with a running host. |
| connectivity | available or offline link, metered or unmetered cost | Defer automatic transfers offline. Keep manual requests available on metered links. |

Unknown readings carry no assertion. A missing optional capability means the host
does not implement that signal. An available link says nothing about any
particular provider. Login errors, rate limits and failed requests stay local
to that service.

## Experience and recovery

Keep local actions, timers, drawings and draft editing usable offline. Preserve
the existing character and controls through window and power changes. Suppress
ambient motion where appropriate and honor reduced motion. Give the user one
clear explanation for a failed send and an explicit way to proceed.

A draft is editable until admitted. Once stored, its message ID identifies the
question. A failed reply can retain partial text. A retry must target the latest
eligible interrupted turn and cannot append another question. Once a tool has
started, a remote mutation might have succeeded even if the network dropped.
Require the user to check its state before taking another action.

Reconnection never sends drafts. Defer unstarted background turns until the
connection settles. Recheck queued work against its history before dispatch.
Do not replay stale check-ins, obsolete timer phases or uncertain actions.

## Electron integration

The main process samples Electron’s link state when starting, on renderer
network hints, when returning to the window and after wake. A local 15-second
check covers periods without a renderer. No internet probes run. The renderer
receives only the offline flag and motion setting. It never receives a raw
power, wake or network event through this API.

| Observation | Desktop adapter |
| --- | --- |
| Suspend and resume | Electron power monitor |
| Source | Electron on macOS and Windows |
| Energy saver | macOS ProcessInfo with a local change notification, Windows PowerManager |
| Transfer cost | Windows network profile, sampled on refresh and once a minute |
| Window | Show, hide, minimize, restore, focus, blur and close of the chat window |

Unsupported readings and failed native queries return `unknown`. Source and
energy saver remain independent. The timer resume hook and the lifecycle
signal share the same native listener. Pomodoro and Flash Cards use lifecycle
when available and fall back to the timer hook on older hosts.

After wake or reconnection Lumen waits 1.5 seconds for a stable link before
resuming pending conversation jobs and deferred connection setup. Loopback
servers can start offline. Manual requests remain explicit. Metered cost is
advisory for extension authors. Each provider handles its own outages and
authorization errors.

## Retry contract

A saved question has a message ID. An interrupted reply without a tool execution
gets a new single-use attempt ID. Both IDs must match the latest eligible turn
inside the storage transaction. A retry keeps previous partial replies visible
and excludes them from model input. A new question, a successful retry or
clearing history invalidates the previous request. After a tool execution the
card asks the user to verify the result. Cancelling a generation never schedules
a retry.
