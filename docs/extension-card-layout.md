# Extension card layout

Extension panels describe semantic content. The shared UI renderer owns geometry,
control sizing, scrolling, and placement. Both the inline card and modal host use
one layout. Extensions must not assume a viewport height or render their own
header or action bar.

## Card selection

With several visible slots, `SlotDock` opens a group of buttons and focuses the active card or the first available one. Tab moves through the group. Escape and clicks on the backdrop return focus to the folder button. When a card opens in a dialog, the dialog takes focus and returns it to the folder button on close. A single visible slot appears directly in the dock. Keep slot labels concise so Lumen can show the names below their icons.

## Regions

| Region   | Contract                                                    | Rendering responsibility                                                                                                                                         |
| -------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity | `PanelFrame.title`                                          | Fixed header, stable extension name, host-reserved leading avatar space, close control on the right.                                                             |
| State    | `PanelFrame.status`, `PanelFrame.progress`                  | Compact header state and progress; use these instead of adding status rows to a list or replacing the title with a changing state.                               |
| Content  | `ListPanelConfig`, `GridPanelConfig`, `CardsPanelConfig`, `CanvasPanelConfig`, `ScenePanelConfig`, `DocumentPanelConfig`, or `FormPanelConfig` | Takes the remaining height. Lists and documents scroll; boards fit the available width and height; study text scrolls within its face.                                         |
| Controls | `PanelFrame.actions`, study `answerInput`                   | Fixed footer, ordered actions, consistent button sizing. Study answer input and submit occupy this same region. Controls remain available while content scrolls. |

`PanelFrame` is the shared React-free contract inherited by each panel kind.
`PanelProgress` is shared across kinds. `status` and `progress` are optional because
some panels have no meaningful state or progress. Study panels require progress.
The front/revealed study union determines whether submission or rating is
available; the layout uses that same interaction state machine.
Once an answer is revealed, the layout keeps the question above it, so extensions
shouldn't repeat the question in the answer or the result message.

## Action identity and recovery

The React-free `@vokality/ragdoll-extensions/slots` entrypoint handles the full round trip. A host serializes owner state with `serializeSlotState` and binds remote callbacks with `hydrateSlotState(snapshot, send)`. On receipt it parses the request with `slotActionRequestSchema`, verifies the active registration and calls `dispatchSlotAction` with the latest state. The caller awaits completion and receives failures so the control can offer a retry.

Keep section IDs unique in the card, and action and item IDs unique among their siblings. Each city in the [Weather example](../examples/extension-weather/src/index.ts) can use `switch-units` because the enclosing city ID travels with the request. Root items and section items have separate scopes. Ambiguous targets, hidden cards and disabled controls reject delivery. Study answers target the current attempt.

Reuse an ID only while the operation and target remain the same. Notes uses `delete:<noteId>` so a delayed delete cannot remove a different note. While a footer or section action is pending, the button retains keyboard focus, exposes its busy state and ignores further activations.

When an update removes the focused control, focus moves to the document body, the answer field, the first available footer action or the first selectable row, in that order. Close receives focus only when the card has none of these. A study answer field keeps focus while its answer is checked, and the rating actions become available when the card turns over.

Lumen binds actions to the current extension instance. A stale control cannot invoke its replacement. The renderer keeps healthy stores subscribed while another card is unavailable. A valid update from the same registration restores the missing card.

## Authoring

- Keep the title stable. Put “Your turn”, “Paused”, and similar state in `status`.
- Use short action labels and one primary action where possible. Preserve array
  order; the renderer does not infer priority from an extension-specific ID.
- Keep section actions attached to their section. Scene controls follow their subject. Other panel actions go in the footer, including empty and completed states.
- Choose lists for growing collections, documents for long-form text, and small
  grids for bounded boards. Use a form to collect several answers. Avoid using
  list rows to simulate toolbars, progress bars, forms, or a note body.
- Use `answerInput` for study submission. It stays beside the other footer controls;
  the host handles pending and failed submissions without replacing the input.
- Supply meaningful empty messages that explain the next step in user language.
  The renderer centers the message in the card under the slot's icon.

Lumen supplies the card bounds and avatar inset. The shared renderer determines
body geometry from those bounds, including board aspect ratio. It does not rely
on a Lumen-specific board width or a bottom-sheet viewport calculation. Extra
footer actions remain reachable by horizontal scrolling; content never pushes
the footer out of the card. Hosts should provide enough height for the fixed
header and controls plus a usable content area; Lumen adjusts card height to the window and available chat space. Before a
conversation starts, the card uses the free space up to 520px.

`apps/chat/tests/character-card.html` exercises both 480×800 and 400×600 hosts,
including long lists, long study text, board containment, pinned controls,
persistent character canvas, and a visible, interactive chat composer.

## Agent control

Lumen exposes separate app-owned tools: `lumen_list_cards`, `lumen_open_card`
(with an available `slotId`), and `lumen_close_card`. These tools control
presentation only. Reading tasks, starting a timer, and playing a move remain
independent extension actions. An extension does not need to add card-opening
metadata or depend on the app to participate; its registered visible slots are
already discoverable through the host.

`AppToolService` combines extension tools with app controls for the agent.
`ExtensionCardService` owns the current selection in Electron, and both agent
calls and authorized toolbar IPC use it. Selection changes are published to the
renderer, including changes received during slot hydration. Unknown or hidden
cards cannot be opened; hiding or unregistering the active slot closes it.
Closing a card does not dispose its extension or cancel its activity.

App-control tool names are reserved and cannot be shadowed by extension tools.

## Showing edits

A canvas or grid can include a [panel change](extension-activity.md) with the affected IDs and revision. The renderer applies motion only to those targets on a mounted card. Reopening a card, restoring saved state or enabling reduced motion shows the complete result immediately. Keep the full content and controls available throughout playback.

## Canvas panels

A `CanvasPanelConfig` contributes a typed `CanvasDocument` to the standard header/content/footer layout. The React-free contract, schemas, and SVG exporter are available from the extension framework's core and slots entrypoints. `CanvasPanel` is available from `/ui`; it fits SVG viewBox coordinates into the available body space while preserving aspect ratio.

Canvas elements are a discriminated union of rectangles, ellipses, paths, and text. The drawing contains data, never arbitrary SVG markup or callbacks. `serializeSlotState` copies the document and removes footer callbacks; hosts restore standard `panel-action` handlers as for other panel types. Export SVG is a local renderer download control.

The first-party `@vokality/ragdoll-extension-canvas` package owns document persistence, revisions, batch edits, and undo. It contributes `canvas.main`; the host's existing card tools control its visibility independently.

## Document panels

A `DocumentPanelConfig` contributes a plain-text `body` to the standard header/content/footer layout. The renderer preserves line breaks and scrolls the body; it does not interpret markup. `serializeSlotState` copies the body and removes footer callbacks; hosts restore standard `panel-action` handlers as for canvas.

The first-party `@vokality/ragdoll-extension-notes` package owns note persistence and list/detail projection. It contributes `notes.main` and stores a validated `{ notes }` document before publishing a new slot state. Selected-note identity remains runtime view state; opening a note or returning to the list does not write storage. Writing a note does not open the card; use the host's card tools independently.

## Form panels

A `FormPanelConfig` describes up to 12 fields with the same definitions as extension settings: text, number, yes or no, and choice. Secrets are rejected because answers can reach the model. The shared renderer shows labels, defaults and errors, and only submits values that match the fields. `onSubmit` receives those values. Reject it to show an error and keep what the user typed.

Give each form a `formId`. The same ID keeps unfinished input while the panel updates. A new ID clears it. IPC sends `form-submit` with the form ID, so a late submission cannot reach a different form.

## Panels in the conversation

The same panel kinds work inside the conversation through [conversation views](./extension-conversation.md#views). There, a panel grows with its content up to a maximum height and has no close button.

## List entry and illustrated scenes

A list can declare `entry` with a stable ID, a short submit label, a placeholder and a maximum of 100 characters. Implement `onSubmit` to validate and commit the value. The renderer disables repeated submissions, keeps input after failure and clears it on success. IPC sends `entry-submit` with the current entry ID. Keep descriptive errors safe to display.

Use the optional list `scene` for a decorative sky with a caption, as in Weather. For an interactive meadow choose a `scene` panel. Each subject has a stable ID, artwork, a label, a short description and an optional `actionId` that references one of the panel’s actions. The renderer shows the selected subject’s control inside the illustration. The counter stays visible and the question mark opens a short guide. Supply `change` to animate the subject that grew. The shared renderer honors `PanelMotion` and reduced motion.

Pass `resizable` to `InlineSlotPanel` when the host can give it more space. Style the parent using `data-expanded="true"` on the same inline panel. Keep the conversation and composer reachable. Escape dismisses an open guide, then restores the ordinary card size, then closes the card. The close button always closes the card. The fixture in `apps/chat/tests/app-layout.js` exercises planting, watering, resizing and draft preservation.
