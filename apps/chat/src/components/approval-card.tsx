import { useId, useState } from "react";
import type { ApprovalRequest, InputResponse } from "../../shared/tool-input";
import { Button } from "./ui/button";
import { Notice } from "./ui/notice";
import "./conversation-items.css";

/** Asks before a tool changes something. Rejects when the answer was not saved. */
export function ApprovalCard({
  request,
  respond,
}: {
  request: ApprovalRequest;
  respond: (response: InputResponse) => Promise<void>;
}) {
  const titleId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choose = async (response: InputResponse) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await respond(response);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };
  return (
    <section
      className="approval-card"
      aria-labelledby={titleId}
      data-open-question
    >
      <h3 id={titleId}>{request.message}</h3>
      {request.details.length > 0 && (
        <dl tabIndex={0} aria-label="What will be sent">
          {request.details.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {error && <Notice tone="error" message={error} />}
      {/* The buttons stay focusable while an answer is being saved. */}
      <div className="approval-actions" aria-busy={pending}>
        <Button
          variant="primary"
          aria-disabled={pending}
          onClick={() => void choose({ action: "approve", remember: false })}
        >
          Allow
        </Button>
        {request.canRemember && (
          <Button
            aria-disabled={pending}
            onClick={() => void choose({ action: "approve", remember: true })}
          >
            Always allow
          </Button>
        )}
        <Button
          variant="ghost"
          aria-disabled={pending}
          onClick={() => void choose({ action: "decline" })}
        >
          Don’t allow
        </Button>
      </div>
    </section>
  );
}
