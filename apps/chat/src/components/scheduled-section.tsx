import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import type { ScheduledActionInfo } from "../../shared/scheduled-actions";
import type { ScheduledActionService } from "../application/scheduled-action-service";
import { useTimedConfirm } from "../hooks/use-timed-confirm";
import { Button } from "./ui/button";
import { Disclosure } from "./ui/disclosure";
import { Notice } from "./ui/notice";
import "./scheduled-section.css";

export function ScheduledSection({
  service,
}: {
  service: ScheduledActionService;
}) {
  const [actions, setActions] = useState<ScheduledActionInfo[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [notCancelled, setNotCancelled] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const section = useRef<HTMLElement>(null);
  const moveFocus = useRef(false);

  useEffect(() => {
    let latest = 0;
    const refresh = async () => {
      const request = ++latest;
      try {
        const next = await service.list();
        if (request !== latest) return;
        setActions(next);
        setLoadFailed(false);
      } catch {
        if (request === latest) setLoadFailed(true);
      }
    };
    const unsubscribe = service.subscribe(() => void refresh());
    void refresh();
    return () => {
      latest = -1;
      unsubscribe();
    };
  }, [service, attempt]);

  // The button that had focus goes away with its row.
  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (
      section.current?.querySelector<HTMLElement>("li button") ??
      section.current
    )?.focus();
  }, [actions]);

  const cancel = async ({ id, title }: ScheduledActionInfo) => {
    setNotCancelled(undefined);
    try {
      await service.cancel(id);
      moveFocus.current = true;
      setActions((current) => current?.filter((action) => action.id !== id));
    } catch {
      setNotCancelled(title);
    }
  };

  return (
    <section
      ref={section}
      tabIndex={-1}
      className="settings-section scheduled-section"
      aria-label="Scheduled"
    >
      <p className="settings-description">
        Lumen does these on its own while it’s open, posts the result in your
        chat and notifies you. Each run uses your AI key.
      </p>
      {loadFailed && (
        <Notice
          tone="error"
          message="Couldn’t load what’s scheduled. Nothing was changed."
          action={
            <Button onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </Button>
          }
        />
      )}
      {notCancelled && (
        <Notice
          tone="error"
          message={`Couldn’t cancel “${notCancelled}”. It’s still scheduled, so try again.`}
        />
      )}
      {!actions && !loadFailed && (
        <p className="settings-feedback" role="status">
          Loading…
        </p>
      )}
      {actions?.length === 0 && (
        <p className="scheduled-empty">
          Nothing is scheduled. Ask Lumen to do something later, for example
          “Check the flight price again tomorrow at 9”.
        </p>
      )}
      {actions && actions.length > 0 && (
        <ul>
          {actions.map((action) => (
            <ScheduledRow
              key={action.id}
              action={action}
              onCancel={() => cancel(action)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ScheduledRow({
  action,
  onCancel,
}: {
  action: ScheduledActionInfo;
  onCancel: () => Promise<void>;
}) {
  const confirm = useTimedConfirm();
  const [cancelling, setCancelling] = useState(false);
  const { title, when, instructions } = action;
  const press = async (event: MouseEvent) => {
    if (!confirm.press(event)) return;
    setCancelling(true);
    await onCancel();
    setCancelling(false);
  };
  return (
    <li>
      <div className="scheduled-row">
        <div>
          <strong>{title}</strong>
          <span>{when}</span>
        </div>
        <Button
          variant={confirm.isArmed ? "danger" : "secondary"}
          aria-label={`${confirm.isArmed ? "Confirm cancel" : "Cancel"} ${title}`}
          loading={cancelling}
          loadingLabel="Cancelling…"
          onClick={(event) => void press(event)}
        >
          {confirm.isArmed ? "Confirm cancel" : "Cancel"}
        </Button>
      </div>
      <Disclosure summary="What Lumen will do">
        <p>{instructions}</p>
      </Disclosure>
    </li>
  );
}
