# Lumen UI controls

Shared controls live in `apps/chat/src/components/ui`. Import them directly
from their modules; they are internal to Lumen and add no package dependency.

- `button.tsx`: `Button` and `IconButton`. Buttons default to `type="button"`.
  Choose `primary`, `secondary`, `ghost`, `danger`, or `plain` appearance.
  `loading` disables activation, exposes `aria-busy`, and renders a decorative
  spinner alongside `loadingLabel` (or the normal children). An explicitly
  disabled button stays disabled when loading ends. `IconButton` requires an
  accessible `aria-label`. An icon-only loading state also needs a label.
- `input.tsx`: `TextInput`, `Textarea`, `Select`, and `Checkbox` preserve
  native values, events, attributes, and React 19 refs. A numeric input still
  exposes `event.currentTarget.valueAsNumber`; callers validate domain values.
- `switch.tsx`: `Switch` takes `checked` and `onCheckedChange(next)` and
  renders a native button with `role="switch"` and `aria-checked`. Give it a
  stable accessible name. It retains native keyboard activation and disabled
  behavior without implementing a second keyboard handler.
- `field.tsx`: `Field` owns a visible label, stable control ID, optional
  description, and error. Its render callback supplies props to spread onto
  exactly one control. This works through wrappers and fragments without
  cloning children or losing types. `id`, when supplied, identifies the control.

```tsx
import { Button } from "./ui/button";
import { Field } from "./ui/field";
import { TextInput } from "./ui/input";

<Field label="Name" description="How Lumen should address you" error={error}>
  {(control) => (
    <TextInput
      {...control}
      value={name}
      onChange={(event) => setName(event.currentTarget.value)}
    />
  )}
</Field>;

<Button type="submit" variant="primary" loading={saving} loadingLabel="Saving…">
  Save
</Button>;
```

`Field.required` adds the visible marker and `aria-required`; use the native
control's `required` prop when browser constraint validation is appropriate.
Descriptions normally follow the control; `descriptionPosition="before"`
groups a description with the label, as in extension configuration. An error
sets `aria-invalid` and joins the description through `aria-describedby`.

Continue using native headings, paragraphs, sections, forms, fieldsets, and
labels for simple checkboxes. Shared CSS tokens and control styles remain in
`styles/global.css`; `ui/controls.css` owns field layout and invalid-state
styling. Screen styles may set layout, density, and specialized appearances.
Use the shared components for interactive controls rather than rebuilding
their loading, labeling, or toggle contracts in each screen.

Icons use [Phosphor](https://phosphoricons.com/) with the duotone weight,
inherited theme colors, and decorative SVGs inside named controls. Lumen
controls use `ui/icons.tsx`; extension icons resolve from the React-free
`PresetIconName` contract in `ragdoll-extensions/slots` through the `/ui`
registry. Import individual Phosphor modules so development builds only load
the glyphs in use.

Each built-in card has a distinct icon: Tasks uses a checklist, Working List
uses bullets, Notes uses a notebook, Flash Cards uses stacked cards, Pomodoro
uses a stopwatch, Tic-Tac-Toe uses a game controller, and Canvas uses a palette.
The Character extension provides tools without a card and has no dock icon.

The browser suite includes `tests/ui-controls.html` for native ref and event
forwarding, wrapped-control labels, hint/error associations, error recovery,
switch state, loading and disabled behavior, and default versus explicit form
submission. Existing browser fixtures exercise setup, settings,
profile, connections, extension configuration, and composer flows.

## Extension card interactions

Starter suggestions and card draft buttons focus the composer and preserve existing text. Sending always takes a separate action. Use a short verb such as **Draw** or **Edit note** for a draft button.

For list rows, use `emphasis: "metric"` for a key number, `progress` for a measured amount and `actionLabel` to describe what choosing a row does. Use `retainGridOnResult` when the final board explains the result. The shared grid fits both available dimensions. Canvas opens a larger view with **Expand** and returns focus on close. A newly earned result or a transition from active to success can prompt a nod when the card is visible and motion is enabled. Timer ticks leave the character alone.

When a built-in fails to start, use **Retry** under **Settings → Extensions → Features**. Retry activates that extension independently and keeps its saved data.

## Offline and interrupted replies

Keep the offline indicator in the header without shifting the dock or the portrait. The composer stays editable and never submits on reconnect. Keep an interrupted answer in its bubble with the **Partial reply** label. **Retry reply** uses the original saved question and returns focus to the composer. If the agent reached a tool, prompt the user to check its effect before repeating the action.

Use `PanelMotion` from the extension UI entrypoint to disable card animations in a hidden window or when energy saver is active. Committed changes remain visible. The portrait accepts `idle={false}` to suppress idle movement while preserving explicit expressions and `still` to pause rendering while hidden.

## List entry and illustrated scenes

A list can declare `entry` with a stable ID, a short submit label, a placeholder and a maximum of 100 characters. Implement `onSubmit` to validate and commit the value. The renderer disables repeated submissions, keeps input after failure and clears it on success. IPC sends `entry-submit` with the current entry ID. Keep descriptive errors safe to display.

Use the optional list `scene` for a decorative sky with a caption, as in Weather. For an interactive meadow choose a `scene` panel. Each subject has a stable ID, artwork, a label, a short description and an optional `actionId` that references one of the panel’s actions. The renderer shows the selected subject’s control inside the illustration. The counter stays visible and the question mark opens a short guide. Supply `change` to animate the subject that grew. The shared renderer honors `PanelMotion` and reduced motion.

Pass `resizable` to `InlineSlotPanel` when the host can give it more space. Style the parent using `data-expanded="true"` on the same inline panel. Keep the conversation and composer reachable. Escape dismisses an open guide, then restores the ordinary card size, then closes the card. The close button always closes the card. The fixture in `apps/chat/tests/app-layout.js` exercises planting, watering, resizing and draft preservation.
