import { useState } from "react";
import {
  ConversationQuestion,
  type AnswerQuestion,
} from "../components/conversation-question";
import type {
  ConversationInputItem,
  InputRequest,
  InputResponse,
} from "../../shared/tool-input";
import { Wordmark } from "../components/sky";
import { ModalShell } from "../components/modal-shell";
import { Button, IconButton } from "../components/ui/button";
import { FilePickerButton } from "../components/ui/file-picker-button";
import { Disclosure } from "../components/ui/disclosure";
import { Field } from "../components/ui/field";
import { Icon } from "../components/ui/icons";
import { Checkbox, Textarea, TextInput } from "../components/ui/input";
import { Notice } from "../components/ui/notice";
import { SegmentedControl } from "../components/ui/segmented-control";
import { Select } from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import "../styles/global.css";
import "./gallery.css";

const schedules = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekends", label: "Weekends" },
  { value: "custom", label: "Custom schedule", disabled: true },
];

const defaults = {
  name: "Water the garden",
  schedule: "daily",
  notes: "",
  enabled: true,
  include: true,
};
const questions: InputRequest[] = [
  {
    kind: "approval",
    message: "Allow Linear to run “Create issue”?",
    details: [{ label: "title", value: "Fix the login redirect" }],
    canRemember: true,
  },
  {
    kind: "form",
    message: "Which day suits you for the dentist?",
    submitLabel: "Choose day",
    fields: {
      day: {
        type: "select",
        label: "Day",
        required: true,
        options: [
          { value: "monday", label: "Monday" },
          { value: "friday", label: "Friday" },
        ],
      },
    },
  },
];
const states = ["Ready", "Saving", "Error"] as const;
const densities = ["Default", "Compact"] as const;

/** Shows a question, then the record that replaces it once answered. */
function QuestionStory({ index }: { index: number }) {
  const [response, setResponse] = useState<InputResponse>();
  const request = questions[index];
  if (!request) return null;
  const question: ConversationInputItem = {
    kind: "input",
    id: `gallery:${index}`,
    executionId: "gallery",
    index,
    request,
    ...(response ? { response } : {}),
  };
  const answer: AnswerQuestion = async (_target, next) => setResponse(next);
  return (
    <>
      <ConversationQuestion
        question={question}
        onAnswer={answer}
        onAnswered={() => undefined}
      />
      {response && (
        <Button onClick={() => setResponse(undefined)}>Ask again</Button>
      )}
    </>
  );
}

export function Gallery() {
  const [density, setDensity] = useState<(typeof densities)[number]>("Default");
  const [state, setState] = useState<(typeof states)[number]>("Ready");
  const [preview, setPreview] = useState(defaults);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const saving = state === "Saving";
  const error =
    !preview.name.trim() && !saving
      ? "Enter a habit name to continue."
      : state === "Error"
        ? "You already have a habit with this name."
        : null;
  const mode = density.toLowerCase();
  const changeState = (next: typeof state) => {
    setState(next);
    setSaved(false);
  };
  const edit = (changes: Partial<typeof defaults>) => {
    setPreview((previous) => ({ ...previous, ...changes }));
    if (changes.name !== undefined) setState("Ready");
    setSaved(false);
  };
  const reset = () => {
    setPreview(defaults);
    changeState("Ready");
    setDialogOpen(false);
  };
  const schedule = (
    <Field label="Schedule" description="Use the arrow keys to browse days.">
      {(control) => (
        <Select
          {...control}
          disabled={saving}
          options={schedules}
          value={preview.schedule}
          onValueChange={(schedule) => edit({ schedule })}
        />
      )}
    </Field>
  );
  const feedback = {
    Ready: saved
      ? "Preview saved until you reload this page."
      : "Try a state to preview the controls. Changes stay on this page.",
    Saving: "Saving your changes…",
    Error: "Your edits are still here. Check the habit name and try again.",
  };
  return (
    <main className="gallery">
      <header>
        <h1>
          <Wordmark /> design system
        </h1>
        <SegmentedControl
          label="Control density"
          options={densities}
          value={density}
          onValueChange={setDensity}
        />
      </header>
      <div className="gallery-palette">
        {(["accent", "mint", "sky", "lemon", "peach", "error"] as const).map(
          (tone) => (
            <span
              key={tone}
              style={{
                background: "var(--" + tone + ")",
                color: "var(--on-" + tone + ")",
              }}
            >
              {tone}
            </span>
          ),
        )}
      </div>
      <div className="gallery-stories" data-density={mode}>
        <section className="card">
          <h2>Fields and choices</h2>
          <Field label="Habit" required error={error}>
            {(control) => (
              <TextInput
                {...control}
                value={preview.name}
                disabled={saving}
                onChange={(event) => edit({ name: event.currentTarget.value })}
              />
            )}
          </Field>
          {schedule}
          <Field label="Notes">
            {(control) => (
              <Textarea
                {...control}
                rows={2}
                value={preview.notes}
                disabled={saving}
                placeholder="Add a detail…"
                onChange={(event) => edit({ notes: event.currentTarget.value })}
              />
            )}
          </Field>
          <label>
            Check-ins
            <Switch
              aria-label="Check-ins"
              disabled={saving}
              checked={preview.enabled}
              onCheckedChange={(enabled) => edit({ enabled })}
            />
          </label>
          <label>
            Include in daily briefing
            <Checkbox
              disabled={saving}
              checked={preview.include}
              onChange={(event) =>
                edit({ include: event.currentTarget.checked })
              }
            />
          </label>
        </section>
        <section className="card">
          <h2>Actions and feedback</h2>
          <SegmentedControl
            label="Preview state"
            options={states}
            value={state}
            onValueChange={changeState}
          />
          <Notice
            tone={error ? "error" : "info"}
            message={feedback[error ? "Error" : state]}
          />
          <div className="gallery-actions">
            <Button
              variant="primary"
              loading={saving}
              loadingLabel="Saving…"
              disabled={!!error}
              onClick={() => setSaved(true)}
            >
              Save preview
            </Button>
            <Button disabled={saving} onClick={reset}>
              Reset
            </Button>
            <IconButton
              disabled={saving}
              aria-label="Open preview settings"
              onClick={() => setDialogOpen(true)}
            >
              <Icon name="settings" />
            </IconButton>
            <FilePickerButton
              disabled={saving}
              aria-label="Choose files"
              onPick={() => setSaved(true)}
            >
              <Icon name="attach" />
            </FilePickerButton>
          </div>
          <Disclosure summary="Optional settings">
            <p>Use this for settings most people can skip.</p>
          </Disclosure>
          <h2>Typography</h2>
          <p>Fredoka for headings. Nunito for the controls and conversation.</p>
          <small>Use captions for hints and supporting details.</small>
          <Button
            variant="ghost"
            disabled={saving}
            onClick={() => setDialogOpen(true)}
          >
            Preview a dialog <Icon name="next" />
          </Button>
        </section>
        <section className="card">
          <h2>Questions in the conversation</h2>
          <p>
            Use an approval before a tool changes something outside Lumen or
            deletes data. Use a form when a tool needs details it can’t guess.
          </p>
          {questions.map((question, index) => (
            <QuestionStory key={question.kind} index={index} />
          ))}
        </section>
      </div>
      {dialogOpen && (
        <ModalShell
          title="Preview settings"
          maxWidth={390}
          onClose={() => setDialogOpen(false)}
        >
          <div className="gallery-dialog" data-density={mode}>
            {schedule}
            <Button variant="danger" onClick={reset}>
              Discard preview changes
            </Button>
            <Button onClick={() => setDialogOpen(false)}>Done</Button>
          </div>
        </ModalShell>
      )}
    </main>
  );
}
