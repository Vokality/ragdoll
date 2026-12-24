import {
  latestOccurrence,
  occurrenceAfter,
  scheduledAt,
  scheduleSchema,
} from "@vokality/ragdoll-extensions";
import { z } from "zod";
import {
  isScheduledRun,
  type ConversationEntry,
  type PendingAgentTurn,
  type ScheduledRunEvent,
} from "./conversation.js";

/** Something Lumen does itself at a set time, saved apart from the chat. */
export const scheduledActionSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().trim().min(1).max(80),
  /** Everything Lumen needs to know, because the chat may be cleared first. */
  instructions: z.string().trim().min(1).max(2000),
  /** The occurrence Lumen has yet to finish. */
  schedule: scheduleSchema,
});
export type ScheduledAction = z.infer<typeof scheduledActionSchema>;

/** The saved data a run passes through. */
export interface ScheduledWork {
  scheduledActions: ScheduledAction[];
  conversation: ConversationEntry[];
  pendingAgentTurns: PendingAgentTurn[];
}

interface QueuedWork {
  readonly conversation: readonly ConversationEntry[];
  readonly pendingAgentTurns: readonly PendingAgentTurn[];
}

/** Runs waiting for their turn, by action. An action has at most one. */
export function queuedRuns({
  conversation,
  pendingAgentTurns,
}: QueuedWork): Map<string, ScheduledRunEvent> {
  const pending = new Set(pendingAgentTurns.map((job) => job.triggerEventId));
  return new Map(
    conversation
      .filter(isScheduledRun)
      .filter((run) => pending.has(run.id))
      .map((run) => [run.payload.actionId, run]),
  );
}

/** When the next action that is not queued yet comes due. */
export function nextRunAt(
  work: QueuedWork & { readonly scheduledActions: readonly ScheduledAction[] },
): number | undefined {
  const queued = queuedRuns(work);
  const times = work.scheduledActions
    .filter(({ id }) => !queued.has(id))
    .map(({ schedule }) => scheduledAt(schedule));
  return times.length ? Math.min(...times) : undefined;
}

/** Queue one run for each action that is due, however many times it was missed. */
export function queueDueActions(
  work: ScheduledWork,
  now: number,
  createId: () => string,
): void {
  const queued = queuedRuns(work);
  for (const action of work.scheduledActions) {
    const schedule = latestOccurrence(action.schedule, now);
    if (!schedule || queued.has(action.id)) continue;
    action.schedule = schedule;
    const run: ScheduledRunEvent = {
      kind: "app-event",
      id: createId(),
      type: "app.scheduled",
      payload: {
        actionId: action.id,
        title: action.title,
        instructions: action.instructions,
        schedule,
      },
      turnPolicy: "start-turn",
      occurredAt: now,
    };
    work.conversation.push(run);
    work.pendingAgentTurns.push({ triggerEventId: run.id, createdAt: now });
  }
}

/** Move a repeating action to its next occurrence and forget any other. */
export function finishRun(
  work: ScheduledWork,
  { payload }: ScheduledRunEvent,
  now: number,
): void {
  const action = work.scheduledActions.find(
    ({ id }) => id === payload.actionId,
  );
  const finishedAt = scheduledAt(payload.schedule);
  // The user may have cancelled or moved it while it ran.
  if (!action || scheduledAt(action.schedule) !== finishedAt) return;
  const next = occurrenceAfter(action.schedule, Math.max(now, finishedAt));
  if (next) action.schedule = next;
  else
    work.scheduledActions = work.scheduledActions.filter(
      (other) => other !== action,
    );
}

/** Take back a run that has not started, so it cannot act on old details. */
export function withdrawRun(work: ScheduledWork, actionId: string): void {
  const run = queuedRuns(work).get(actionId);
  if (!run) return;
  work.pendingAgentTurns = work.pendingAgentTurns.filter(
    (job) => job.triggerEventId !== run.id,
  );
  work.conversation = work.conversation.filter((entry) => entry !== run);
}
