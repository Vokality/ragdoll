# @vokality/ragdoll-extension-tasks

Task management extension for Ragdoll. Provides AI-triggered task tools, live state channels, and slot UI helpers.

Tools that remove tasks are marked `destructive`, so the host asks the user first. Users can attach a task to a message by typing `@`.

Card actions and tools share a queue. Changes become visible once the validated snapshot is saved. A completed task cannot receive focus. When loading older snapshots, Tasks drops a stale selection and keeps the tasks.
