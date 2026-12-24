import { useEffect, useRef } from "react";
import { EmbeddedPanel } from "@vokality/ragdoll-extensions/ui";
import {
  formatDate,
  formatTime,
  type ConfigField,
} from "@vokality/ragdoll-extensions";
import type {
  ConversationInputItem,
  InputRequest,
  InputResponse,
  InputTarget,
} from "../../shared/tool-input";
import { ApprovalCard } from "./approval-card";
import { Icon } from "./ui/icons";
import "./conversation-items.css";

/** Rejects when the answer was not saved, so the question can be tried again. */
export type AnswerQuestion = (
  target: InputTarget,
  response: InputResponse,
) => Promise<void>;

type Respond = (response: InputResponse) => Promise<void>;

/** Something a tool needs from the user, or the record of their answer. */
export function ConversationQuestion({
  question,
  onAnswer,
  onAnswered,
}: {
  question: ConversationInputItem;
  onAnswer: AnswerQuestion;
  /** Called when answering removed the control that had focus. */
  onAnswered: () => void;
}) {
  const { executionId, index, request, response } = question;
  const answered = response !== undefined;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!answered) {
      wasOpen.current = true;
    } else if (wasOpen.current) {
      wasOpen.current = false;
      if (document.activeElement === document.body) onAnswered();
    }
  }, [answered, onAnswered]);

  if (response) return <AnswerRecord request={request} response={response} />;
  const respond: Respond = (answer) => onAnswer({ executionId, index }, answer);
  if (request.kind === "approval")
    return <ApprovalCard request={request} respond={respond} />;
  return (
    <div className="conversation-panel" data-open-question>
      <EmbeddedPanel
        panel={{
          type: "form",
          title: "Lumen needs an answer",
          formId: question.id,
          message: request.message,
          fields: request.fields,
          submitLabel: request.submitLabel ?? "Send answer",
          onSubmit: (values) => respond({ action: "submit", values }),
          actions: [
            {
              id: "decline",
              label: "Skip",
              variant: "secondary",
              onClick: () => respond({ action: "decline" }),
            },
          ],
        }}
      />
    </div>
  );
}

function formatAnswer(
  field: ConfigField,
  value: string | number | boolean,
): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  switch (field.type) {
    case "select":
      return (
        field.options.find((option) => option.value === value)?.label ?? value
      );
    case "date":
      return formatDate(value);
    case "time":
      return formatTime(value);
    default:
      return value;
  }
}

function outcomeLabel(request: InputRequest, response: InputResponse): string {
  switch (response.action) {
    case "approve":
      return response.remember ? "You always allow this" : "You allowed this";
    case "decline":
      return request.kind === "approval"
        ? "You didn’t allow this"
        : "You skipped this";
    case "submit":
      return "You answered";
  }
}

function AnswerRecord({
  request,
  response,
}: {
  request: InputRequest;
  response: InputResponse;
}) {
  const answers =
    request.kind === "form" && response.action === "submit"
      ? Object.entries(request.fields).flatMap(([key, field]) => {
          const value = response.values[key];
          return value === undefined
            ? []
            : [{ key, label: field.label, value: formatAnswer(field, value) }];
        })
      : [];
  return (
    <div className="answer-record">
      <Icon name={response.action === "decline" ? "close" : "success"} />
      <div>
        <p>{request.message}</p>
        <strong>{outcomeLabel(request, response)}</strong>
        {answers.length > 0 && (
          <dl>
            {answers.map(({ key, label, value }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}
