import type { ProfileEdit, UserProfile } from "../../shared/profile";
import { Disclosure } from "./ui/disclosure";
import { Field } from "./ui/field";
import { Notice } from "./ui/notice";
import { Button } from "./ui/button";
import { TextInput, Textarea, Checkbox } from "./ui/input";
import { Select } from "./ui/select";
import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import type { ExperienceService } from "../application/experience-service";
import "./profile-section.css";

export function ProfileSection({ service }: { service: ExperienceService }) {
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot);
  const [edit, setEdit] = useState<ProfileEdit | null>(null);
  const [visibleFacts, setVisibleFacts] = useState(20);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const editing = edit !== null;
  const wasEditing = useRef(editing);
  // Editing replaces the control that had focus, so move focus with it.
  useLayoutEffect(() => {
    if (wasEditing.current === editing) return;
    wasEditing.current = editing;
    section.current
      ?.querySelector<HTMLElement>(editing ? "input" : ":scope > button")
      ?.focus();
  }, [editing]);
  const profile = snapshot?.profile;
  if (!profile)
    return (
      <section className="profile-section" data-density="compact">
        <h3>Personal memory</h3>
        <p>Loading what Lumen remembers…</p>
      </section>
    );
  const begin = () => {
    setEdit({
      name: profile.name,
      notes: profile.notes.map(({ id, text, tier }) => ({ id, text, tier })),
      checkInsEnabled: profile.checkInsEnabled,
      revision: profile.revision,
    });
    setError(null);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!edit || saving) return;
    setSaving(true);
    setError(null);
    try {
      await service.save(edit);
      setEdit(null);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Could not save memory",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <section
      ref={section}
      className="profile-section"
      data-density="compact"
      aria-labelledby="profile-title"
    >
      {error && <Notice tone="error" message={error} />}
      <h3 id="profile-title">Personal memory</h3>
      <p>
        Saved on this device, separate from chat. Lumen sends these details to
        your AI provider to personalize its help.
      </p>
      {edit ? (
        <ProfileEditor
          edit={edit}
          onChange={setEdit}
          saving={saving}
          error={error}
          visibleFacts={visibleFacts}
          onShowMore={() => setVisibleFacts((count) => count + 20)}
          onSubmit={submit}
          onCancel={() => {
            setEdit(null);
            setError(null);
          }}
          onReload={begin}
        />
      ) : (
        <ProfileReview
          profile={profile}
          visibleFacts={visibleFacts}
          onShowMore={() => setVisibleFacts((count) => count + 20)}
          onEdit={begin}
        />
      )}
    </section>
  );
}

function MemoryNoteEditor({
  note,
  onChange,
  onForget,
}: {
  note: ProfileEdit["notes"][number];
  onChange: (note: ProfileEdit["notes"][number]) => void;
  onForget: () => void;
}) {
  return (
    <div className="profile-note">
      <div className="profile-note-fields">
        <Field label="When Lumen uses it">
          {(control) => (
            <Select<typeof note.tier>
              {...control}
              aria-label={`When Lumen uses ${note.text}`}
              value={note.tier}
              onValueChange={(tier) => onChange({ ...note, tier })}
              options={[
                { value: "working", label: "In every chat" },
                { value: "long_term", label: "When it’s relevant" },
              ]}
            />
          )}
        </Field>
        <Field label="Remembered detail">
          {(control) => (
            <Textarea
              {...control}
              maxLength={240}
              value={note.text}
              onChange={(event) =>
                onChange({ ...note, text: event.target.value })
              }
            />
          )}
        </Field>
      </div>
      <Button
        variant="secondary"
        aria-label={`Forget ${note.text}`}
        onClick={onForget}
      >
        Forget
      </Button>
    </div>
  );
}

function ProfileEditor({
  edit,
  onChange,
  saving,
  error,
  visibleFacts,
  onShowMore,
  onSubmit,
  onCancel,
  onReload,
}: {
  edit: ProfileEdit;
  onChange: (edit: ProfileEdit) => void;
  saving: boolean;
  error: string | null;
  visibleFacts: number;
  onShowMore: () => void;
  onSubmit: (event: FormEvent) => Promise<void>;
  onCancel: () => void;
  onReload: () => void;
}) {
  return (
    <form onSubmit={(event) => void onSubmit(event)}>
      <fieldset disabled={saving}>
        <Field label="Name">
          {(control) => (
            <TextInput
              {...control}
              maxLength={80}
              value={edit.name ?? ""}
              onChange={(event) =>
                onChange({
                  ...edit,
                  name: event.target.value.trim() ? event.target.value : null,
                })
              }
            />
          )}
        </Field>
        {edit.notes.slice(0, visibleFacts).map((note) => (
          <MemoryNoteEditor
            key={note.id}
            note={note}
            onChange={(next) =>
              onChange({
                ...edit,
                notes: edit.notes.map((item) =>
                  item.id === next.id ? next : item,
                ),
              })
            }
            onForget={() =>
              onChange({
                ...edit,
                notes: edit.notes.filter((item) => item.id !== note.id),
              })
            }
          />
        ))}
        {edit.notes.length > visibleFacts && (
          <Button variant="secondary" onClick={() => onShowMore()}>
            Show more
          </Button>
        )}
        <label className="profile-check-ins">
          <Checkbox
            checked={edit.checkInsEnabled}
            onChange={(event) =>
              onChange({ ...edit, checkInsEnabled: event.target.checked })
            }
          />
          Occasional check-ins
        </label>
        <div className="settings-form-actions">
          <Button
            variant="primary"
            type="submit"
            loading={saving}
            loadingLabel="Saving…"
          >
            Save
          </Button>
          <Button variant="secondary" onClick={() => onCancel()}>
            Cancel
          </Button>
          {error && (
            <Button variant="secondary" onClick={onReload}>
              Reload saved memory
            </Button>
          )}
        </div>
      </fieldset>
    </form>
  );
}

function ProfileReview({
  profile,
  visibleFacts,
  onShowMore,
  onEdit,
}: {
  profile: UserProfile;
  visibleFacts: number;
  onShowMore: () => void;
  onEdit: () => void;
}) {
  const working = profile.notes.filter((note) => note.tier === "working");
  const longTerm = profile.notes.filter((note) => note.tier === "long_term");
  return (
    <>
      <dl className="profile-facts">
        <div>
          <dt>Name</dt>
          <dd>{profile.name ?? "Not saved"}</dd>
        </div>
        <div>
          <dt>Check-ins</dt>
          <dd>{profile.checkInsEnabled ? "On" : "Off"}</dd>
        </div>
      </dl>
      {profile.notes.length === 0 ? (
        <p className="profile-empty">
          No details saved yet. Tell Lumen what you’d like it to remember.
        </p>
      ) : (
        <>
          <section className="profile-memory" aria-label="Used in every chat">
            <h4>
              Used in every chat <span>{working.length} of 50</span>
            </h4>
            <p>
              When this is full, the details Lumen used least recently move to
              the list below.
            </p>
            {working.length > 0 && (
              <ul>
                {working.map((note) => (
                  <li key={note.id}>{note.text}</li>
                ))}
              </ul>
            )}
          </section>
          <section className="profile-memory" aria-label="Used when relevant">
            <h4>
              Used when relevant{" "}
              <span>
                {longTerm.length} {longTerm.length === 1 ? "detail" : "details"}
              </span>
            </h4>
            <p>
              {profile.longTermSummary ??
                (longTerm.length > 0
                  ? "Lumen will summarize these during your next conversation."
                  : "Nothing here yet.")}
            </p>
            {longTerm.length > 0 && (
              <Disclosure summary="Show saved details">
                <ul>
                  {longTerm.slice(0, visibleFacts).map((note) => (
                    <li key={note.id}>{note.text}</li>
                  ))}
                </ul>
                {longTerm.length > visibleFacts && (
                  <Button variant="secondary" onClick={() => onShowMore()}>
                    Show more
                  </Button>
                )}
              </Disclosure>
            )}
          </section>
        </>
      )}
      <Button variant="secondary" onClick={onEdit}>
        Edit memory
      </Button>
    </>
  );
}
