# @vokality/ragdoll-extension-tasks

Task management extension for Ragdoll. Provides AI-triggered task tools, live state channels, and slot UI helpers.

Tools that remove tasks are marked `destructive`, so a host can ask the user first. Lumen approves them in advance when the user asked for the change. Users can attach a task to a message by typing `@`.

## Reminders

A task can have one reminder: `{ schedule: { date, time, repeat }, state }`. The date and time are local, and `repeat` is `daily`, `weekdays` or `weekly`. The state starts as `scheduled` and becomes `due` once announced, or `missed` when the host was closed or asleep and could only announce it more than five minutes late. Repeats that passed unseen count once.

- `addTask` takes an optional `reminder`. Without a time it saves the task and points the agent to `setTaskReminder`, which asks the user, so skipping that question keeps the task. `setTaskReminder` changes the details it is given and keeps the rest. `removeTaskReminder` keeps the task.
- Without a time, both tools ask the user before anything is saved. Without a date, they use the next time the clock shows that time.
- Finishing a repeating task moves it to its next occurrence and leaves it as `todo`. It waits under **Later** on the card until that day.
- The state is saved before the notification is sent, so a restart never repeats one.

Scheduling needs the host's `timers`. Notifications, wake handling and the daily summary are optional.

## State

Card actions and tools share a queue. Changes become visible once the validated snapshot is saved. A completed task cannot receive focus. When loading older snapshots, Tasks drops a stale selection and keeps the tasks.
