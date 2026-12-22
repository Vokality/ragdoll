# @vokality/ragdoll-extension-notes

Long-form notes the agent writes instead of putting them in the chat bubble.
`notes_open` shows a note in the conversation, where it follows later edits.

Notes is a built-in, always-enabled Lumen extension. It requires host `storage`
and `logger` capabilities and contributes tools, one slot, a `note` view and a
`notes` reference provider, so users can attach a note by typing `@`. It has no
account or configuration requirements.

## Tools

| Tool | Arguments | Result |
| --- | --- | --- |
| `notes_write` | `title`, `body`, optional `id` | Creates a note or replaces the note with that ID; returns its ID, title, excerpt, and update time. Selects the saved note in the slot. |
| `notes_list` | None | Returns the selected note ID and summaries ordered by most recent update. |
| `notes_get` | `noteId` | Returns the full note, including body and timestamps. |
| `notes_open` | `noteId` | Shows the note in the conversation, selects it on the card and returns the current summaries. |
| `notes_delete` | `noteId` | Deletes the note and returns the current summaries. The host asks the user first. |

Keep the ID from `notes_write` to update a note instead of creating another.
Read with `notes_get` before editing when the full content is needed. Tool
failures return `success: false`; writes that fail storage leave the current
state and selection unchanged.

## Limits and persistence

The collection holds at most 40 notes. IDs and titles are limited to 80
characters, bodies to 4,000, and list excerpts to 160. IDs and titles are trimmed;
body whitespace and line breaks are preserved. Empty or whitespace-only text,
duplicate stored IDs, and unknown properties are rejected at the boundary.

State is a Zod-validated list of notes. Mutations write storage first, then
update the slot. Which note is open is session view state and is not persisted.
The list shows titles and excerpts; opening a row shows the full plain-text body.

The card starts on the list. **New note** and **Edit note** prepare an editable
chat message. **All notes** returns to the list. **Delete** targets the note ID
so a delayed click cannot delete a newly selected note. **Undo delete** restores
the most recently deleted note during this session if its ID is still available
and there is space. Closing the card or clearing chat history keeps saved notes.

For local development, restart `bun run dev:chat` after changing extension code.
It builds the packages and Electron bundle before launching. See the public
[extension development guide](https://vokality.github.io/ragdoll/extensions/first-extension.html)
for host registration and distribution.
