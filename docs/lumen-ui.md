# Lumen design system

Run `bun run dev:chat` from the workspace root and open the
[component gallery](http://localhost:5173/design-system). Switch density, try
the saving and error states, and preview a dialog. The gallery uses the same
React controls as the app. It runs only on the development server and keeps
example data in memory. Update [the gallery](../apps/chat/src/design-system/gallery.tsx)
when you change a shared control.

## Visual foundations

- [tokens.css](../apps/chat/src/styles/tokens.css) defines colors, typography,
  spacing, radii, shadows, motion and density. Pair colored surfaces with
  their foreground tokens, such as `--mint` and `--on-mint`. Reserve purple
  for selection and primary actions. Include words or a symbol with status colors.
- Use Fredoka for titles and section headings (`--type-title`, `--type-section`)
  and Nunito for body text and controls. Use `--type-small` for labels and
  `--type-caption` for secondary hints.
- Use the spacing scale from `--space-xs` (4px) through `--space-xl` (24px).
  Default controls suit setup. Set `data-density="compact"` on a group for
  information-dense settings. Both modes keep paired inputs and selects the same height.
- [controls.css](../apps/chat/src/components/ui/controls.css) owns shared
  states and sizing. [select.css](../apps/chat/src/components/ui/select.css)
  owns the popup and trigger details. Keep screen layout local. Add a shared
  variant when a second screen needs the same treatment.
- Keep the global focus ring visible. Use the motion tokens and respect
  reduced motion. Validate the narrowest supported window before shipping.

## React controls

Import controls directly from `apps/chat/src/components/ui`.
`bun run verify:architecture` checks the renderer for native dropdowns and
direct button, input and textarea elements outside the shared controls.

- `button.tsx`: `Button` and `IconButton`. Buttons default to `type="button"`.
  Choose `primary`, `secondary`, `ghost`, `danger`, or `plain` appearance.
  `loading` disables activation, exposes `aria-busy`, and renders a decorative
  spinner alongside `loadingLabel` (or the normal children). An explicitly
  disabled button stays disabled when loading ends. `IconButton` requires an
  accessible `aria-label`. An icon-only loading state also needs a label.
- `file-picker-button.tsx`: `FilePickerButton`, an `IconButton` that opens the
  system file picker and passes the chosen files to `onPick`.
- `input.tsx`: `TextInput`, `Textarea`, and `Checkbox` preserve
  native values, events, attributes, and React 19 refs. A numeric input still
  exposes `event.currentTarget.valueAsNumber`; callers validate domain values.
- `select.tsx` wraps [Base UI Select](https://base-ui.com/react/components/select).
  Pass a controlled string value, labeled options, and `onValueChange`. A ref
  targets the combobox button. Use `name` for form submission. An empty option
  list disables the trigger. Include an explicit empty-string option when
  people can clear a selection. A popup in a dialog stays in its focus scope.
- `segmented-control.tsx` groups a few short, mutually exclusive choices.
  Supply a group label, the visible strings, `value` and `onValueChange`.
  Use Select for longer lists.
- `disclosure.tsx`: `Disclosure` hides optional content behind a `summary`. It
  renders native `details`, so the browser handles the keyboard and open state.
- `notice.tsx` announces `info` as a status and `error` as an alert. Give it
  a message and an optional action. Use a field error for a single invalid value.
  In a dialog, an error stays pinned below the header while the page scrolls.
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
import { Select } from "./ui/select";

<Field label="Name" description="How Lumen should address you" error={error}>
  {(control) => (
    <TextInput
      {...control}
      value={name}
      onChange={(event) => setName(event.currentTarget.value)}
    />
  )}
</Field>;

<Field label="Schedule">
  {(control) => (
    <Select
      {...control}
      value={schedule}
      options={[
        { value: "daily", label: "Every day" },
        { value: "weekdays", label: "Weekdays" },
      ]}
      onValueChange={setSchedule}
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

Use semantic sections, headings, forms, and fieldsets. Associate a simple
checkbox with its label. Within a menu, arrows navigate, typing finds options,
Enter commits, and Escape cancels and returns focus. A second Escape can
dismiss the enclosing dialog.

`ModalShell` keeps a dialog's top edge in one place and lets its height follow
the content, up to 720px. Back and Close stay put as people move between pages.
Back returns one step: it closes an open editor before leaving the page.

Icons use [Phosphor](https://phosphoricons.com/) with the duotone weight,
inherited theme colors, and decorative SVGs inside named controls. Arrows,
carets and the close mark use the bold weight, because duotone has nothing to
fill in a single stroke. Lumen
controls use `ui/icons.tsx`; extension icons resolve from the React-free
`PresetIconName` contract in `ragdoll-extensions/slots` through the `/ui`
registry. Import individual Phosphor modules so development builds only load
the glyphs in use.

Each included card has a distinct icon: Tasks uses a checklist, Working List
uses bullets, Notes uses a notebook, Flash Cards uses stacked cards, Pomodoro
uses a stopwatch, Tic-Tac-Toe uses a game controller, and Canvas uses a palette.
The Character extension provides tools without a card and has no dock icon.

The Electron suite opens the gallery at 350px and 800px and checks nested menu keyboard behavior and focus restoration. The browser suite includes `tests/ui-controls.html` for native ref and event
forwarding, wrapped-control labels, hint/error associations, error recovery,
switch state, loading and disabled behavior, and default versus explicit form
submission. Existing browser fixtures exercise setup, settings,
profile, connections, extension configuration, and composer flows.

## Extension card interactions

Starter suggestions and card draft buttons focus the composer and preserve existing text. Sending always takes a separate action. Use a short verb such as **Draw** or **Edit note** for a draft button.

For tasks, set `checkable` and provide `onToggle`. The checkbox aligns with the first line of the label. Keep supporting text in `sublabel` so it stays below the label. The app layout fixture covers wrapped, blocked and completed tasks.

For list rows, use `emphasis: "metric"` for a key number, `progress` for a measured amount and `actionLabel` to describe what choosing a row does. Use `retainGridOnResult` when the final board explains the result. The shared grid fits both available dimensions. Canvas opens a larger view with **Expand** and returns focus on close. A newly earned result or a transition from active to success can prompt a nod when the card is visible and motion is enabled. Timer ticks leave the character alone.

While an action runs, its control stays focusable, sets `aria-disabled` and ignores further presses, so keyboard focus stays in place. A control that its own action switches off, such as a square on a game board, keeps focus the same way until the user moves on; `useControlState` does both. If it fails, the reason appears beside that control. If the extension stops, its card stays open with the reason while Lumen starts it again.

Wrap content that comes from an extension or a saved message in `RenderBoundary` from the extension UI entrypoint. It shows a short fallback when the content can’t be drawn and tries again when `resetOn` changes.

An action that removes local data shows **Undo** when the data can be restored. When it can’t, use `useTimedConfirm`. A double-click never confirms.

When an extension fails to start or keeps stopping, use **Retry** under **Settings → Extensions → Features**. Retry activates that extension independently and keeps its saved data.

## Offline and interrupted replies

Read a reply to screen readers once, when it is complete. `ReplyAnnouncer` owns that live region; the streaming bubble isn’t one.

The chat follows its newest message until the reader scrolls. A question longer than the view opens at its first line, with the arrow that jumps to the latest message.

Show one banner above the character at a time. An error comes before a stopped extension, which comes before a blocked notification.

Keep the offline indicator in the header without shifting the dock or the portrait. The composer stays editable and never submits on reconnect. Keep an interrupted answer in its bubble with the **Partial reply** label. **Retry reply** uses the original saved question and returns focus to the composer. If the agent reached a tool, prompt the user to check its effect before repeating the action.

Use `PanelMotion` from the extension UI entrypoint to disable card animations in a hidden window or when energy saver is active. Committed changes remain visible. The portrait accepts `idle={false}` to suppress idle movement while preserving explicit expressions and `still` to pause rendering while hidden.

## List entry and illustrated scenes

A list can declare `entry` with a stable ID, a short submit label, a placeholder and a maximum of 100 characters. Implement `onSubmit` to validate and commit the value. The renderer disables repeated submissions, keeps input after failure and clears it on success. IPC sends `entry-submit` with the current entry ID. Keep descriptive errors safe to display.

Use the optional list `scene` for a decorative sky with a caption, as in Weather. For an interactive meadow choose a `scene` panel. Each subject has a stable ID, artwork, a label, a short description and an optional `actionId` that references one of the panel’s actions. The renderer shows the selected subject’s control inside the illustration. The counter stays visible and the question mark opens a short guide. Supply `change` to animate the subject that grew. The shared renderer honors `PanelMotion` and reduced motion.

Pass `resizable` to `InlineSlotPanel` when the host can give it more space. Style the parent using `data-expanded="true"` on the same inline panel. Keep the conversation and composer reachable. Escape dismisses an open guide, then restores the ordinary card size, then closes the card. The close button always closes the card. The fixture in `apps/chat/tests/app-layout.js` exercises planting, watering, resizing and draft preservation.
