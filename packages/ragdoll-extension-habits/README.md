# Habit companion

Build routines with check-ins, streaks and optional reminders.

Use `add_habit`, `list_habits`, `check_habit`, `update_habit` and `remove_habit` to manage scheduled routines. Schedules can be `daily`, `weekdays`, `weekends`, or specific days of the week such as `["monday", "wednesday", "friday"]`. Removing a habit needs the user’s approval. Check-ins use local dates. The card supports editing schedules and specific days, removal and an optional 9 am reminder.

Register `createExtension()` with a host providing storage, logging and timers. Lumen users can turn this card off under Settings → Extensions → Features.
