import { admitQuestion, interruptReply } from "../domain/reply-recovery.js";
import {
  isEmptyDraft,
  type AgentResponse,
  type ConversationItem,
  type ChatSendResult,
  type ChatRequest,
} from "../../shared/conversation.js";
import type { InputResponse, InputTarget } from "../../shared/tool-input.js";
import type { OperationResult } from "../../shared/operation.js";
import { answerQuestion } from "../domain/tool-input.js";
import {
  conversationForTurn,
  isAgentConversationEvent,
  isConversationView,
  isScheduledRun,
  isToolExecution,
  projectVisibleConversation,
  type ToolExecution,
  type ConversationEntry,
  type AgentConversationEvent,
  type ScheduledRunEvent,
} from "../domain/conversation.js";
import { finishRun } from "../domain/scheduled-action.js";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import type { AgentRunner } from "./agent-service.js";
import type { MessageMaterials } from "./message-material-service.js";

export interface ConfiguredAgent {
  create(): Promise<{ runner: AgentRunner; key: string }>;
}

export interface ChatEvents {
  streamingText(text: string, messageId: string): void;
  streamEnded(): void;
}

export type ConversationChangedCallback = (
  conversation: ConversationItem[],
) => void;

/** An event turn that did not finish. A dropped one is never tried again. */
export interface EventTurnFailure {
  event: AgentConversationEvent;
  dropped: boolean;
}

/** Follows runs of scheduled actions through the turn queue. */
export interface ScheduledRuns {
  /** A run ended, with the message it left in the chat if there was one. */
  finished(run: ScheduledRunEvent, message?: string): Promise<void>;
  /** Clearing the chat emptied the queue. */
  refresh(): Promise<void>;
}

/** Records what the user did. Returns the call to finish first, if they answered one. */
type Admit = (entries: ConversationEntry[]) => ToolExecution | undefined;

const NOT_SENT: ChatSendResult = {
  success: false,
  error: "Stopped before the message was sent.",
};
const SHUTTING_DOWN = {
  success: false,
  error: "Application is shutting down",
} as const;

export class ChatApplicationService {
  private turnQueue = Promise.resolve();
  private pendingEventRun: Promise<void> | null = null;
  private eventScanRequested = false;
  /** Messages and answers from the user that have not started yet. */
  private readonly waiting = new Set<AbortController>();
  private activeTurn: AbortController | null = null;
  private stopping = false;
  private endHold = () => {};
  private readonly eventFailures = new Map<
    string,
    { count: number; retryAfter: number }
  >();
  private static readonly MAX_EVENT_RETRIES = 5;
  private static readonly EVENT_RETRY_BASE_MS = 10_000;

  private readonly storage: StorageRepository;
  private readonly materials: MessageMaterials;
  private readonly agent: ConfiguredAgent;
  private readonly conversationChanged: ConversationChangedCallback;
  private readonly reportError: (
    error: unknown,
    failure?: EventTurnFailure,
  ) => void;
  private readonly backgroundReady: () => boolean;
  private readonly scheduledRuns?: ScheduledRuns;

  constructor(
    storage: StorageRepository,
    materials: MessageMaterials,
    agent: ConfiguredAgent,
    conversationChanged: ConversationChangedCallback,
    reportError: (error: unknown, failure?: EventTurnFailure) => void,
    backgroundReady: () => boolean = () => true,
    scheduledRuns?: ScheduledRuns,
  ) {
    this.storage = storage;
    this.materials = materials;
    this.agent = agent;
    this.conversationChanged = conversationChanged;
    this.reportError = reportError;
    this.backgroundReady = backgroundReady;
    this.scheduledRuns = scheduledRuns;
  }

  /** Messages sent while Lumen is still starting are answered once it is ready. */
  holdUntil(ready: Promise<void>): void {
    const stopped = new Promise<void>((resolve) => {
      this.endHold = resolve;
    });
    void this.enqueueTurn(() => Promise.race([ready, stopped])).catch(
      this.reportError,
    );
  }

  async getConversation(): Promise<ConversationItem[]> {
    const data = await this.storage.read();
    return projectVisibleConversation(data.conversation);
  }

  clearConversation(): Promise<OperationResult> {
    if (this.stopping) return Promise.resolve(SHUTTING_DOWN);
    for (const reply of this.waiting) reply.abort();
    this.activeTurn?.abort();
    return this.enqueueTurn(async () => {
      if (this.stopping) return SHUTTING_DOWN;
      this.eventFailures.clear();
      await this.storage.update((draft) => {
        draft.conversation = [];
        draft.pendingAgentTurns = [];
      });
      this.conversationChanged([]);
      await this.scheduledRuns?.refresh().catch(this.reportError);
      // The chat is already cleared. Files left behind go at the next start.
      await this.materials.retain([]).catch(this.reportError);
      return { success: true };
    });
  }

  sendMessage(
    message: ChatRequest,
    events: ChatEvents,
  ): Promise<ChatSendResult> {
    if (!("content" in message))
      return this.reply(events, message.messageId, async () => (entries) => {
        admitQuestion(entries, message, message.messageId, {});
        return undefined;
      });
    if (isEmptyDraft(message))
      return Promise.resolve({ success: false, error: "Message is empty" });
    if (this.stopping) return Promise.resolve(SHUTTING_DOWN);
    return this.reply(
      events,
      message.id,
      async (signal) => {
        const material = await this.materials.collect(message, signal);
        return (entries) => {
          admitQuestion(entries, message, message.id, material);
          return undefined;
        };
      },
      { onSaved: () => this.materials.sent(message), saveOnQuit: true },
    );
  }

  /** Answer the question a tool call is waiting on, then continue the reply. */
  answerQuestion(
    target: InputTarget,
    response: InputResponse,
    events: ChatEvents,
  ): Promise<ChatSendResult> {
    return this.reply(
      events,
      target.executionId,
      async () => (entries) =>
        answerQuestion(entries, target, response, Date.now()),
    );
  }

  /**
   * Run one user turn. Nothing is saved until `prepare` succeeds. With
   * `saveOnQuit`, quitting first still saves it, with a way to retry.
   */
  private reply(
    events: ChatEvents,
    questionId: string,
    prepare: (signal: AbortSignal) => Promise<Admit>,
    {
      onSaved,
      saveOnQuit = false,
    }: { onSaved?: () => void; saveOnQuit?: boolean } = {},
  ): Promise<ChatSendResult> {
    const abort = new AbortController();
    this.waiting.add(abort);
    const stopped = new Promise<ChatSendResult>((resolve) => {
      abort.signal.addEventListener("abort", () => {
        if (this.waiting.delete(abort)) resolve(NOT_SENT);
      });
    });
    const turn = this.enqueueTurn<ChatSendResult>(async () => {
      if (!this.waiting.delete(abort)) return NOT_SENT;
      const quitting = this.stopping;
      if (quitting && !saveOnQuit) return SHUTTING_DOWN;
      this.activeTurn = abort;
      let streamed = "";
      let messageId = globalThis.crypto.randomUUID();
      let assistantSaveStarted = false;
      let saved = false;
      let answered: ToolExecution | undefined;
      try {
        const admit = await prepare(abort.signal);
        abort.signal.throwIfAborted();
        const data = await this.storage.update((draft) => {
          answered = admit(draft.conversation);
        });
        saved = true;
        onSaved?.();
        this.publishConversation(data.conversation);
        if (quitting) throw new Error(SHUTTING_DOWN.error);

        const { runner, key } = await this.agent.create();
        await runner.runUserTurn(
          key,
          conversationForTurn(data).filter(
            (entry) => !("role" in entry && entry.incomplete),
          ),
          {
            onText: (text) => {
              streamed += text;
              events.streamingText(text, messageId);
            },
            onMessage: async (response) => {
              assistantSaveStarted = true;
              const completed = await this.appendAssistantResponse(
                response,
                messageId,
              );
              streamed = "";
              messageId = globalThis.crypto.randomUUID();
              assistantSaveStarted = false;
              this.publishConversation(completed);
            },
            onShown: (conversation) => this.publishConversation(conversation),
          },
          abort.signal,
          answered,
        );
        return { success: true };
      } catch (error) {
        // Preserve visible progress on cancellation and failures without replaying
        // a save whose outcome may be uncertain.
        if (!assistantSaveStarted) {
          try {
            const partial = streamed.trim();
            let conversation: readonly ConversationEntry[];
            if (saved && !abort.signal.aborted) {
              const updated = await this.storage.update((draft) => {
                interruptReply(
                  draft.conversation,
                  questionId,
                  partial,
                  messageId,
                );
              });
              conversation = updated.conversation;
            } else if (partial) {
              conversation = await this.appendAssistantResponse(
                { content: partial },
                messageId,
              );
            } else {
              conversation = (await this.storage.read()).conversation;
            }
            this.publishConversation(conversation);
          } catch (persistenceError) {
            this.reportError(persistenceError);
          }
        }
        if (abort.signal.aborted) return saved ? { success: true } : NOT_SENT;
        return {
          success: false,
          ...(saved ? { saved: true } : {}),
          error: error instanceof Error ? error.message : String(error),
        };
      } finally {
        events.streamEnded();
        if (this.activeTurn === abort) this.activeTurn = null;
      }
    });
    return Promise.race([turn, stopped]);
  }

  /**
   * Stops what the user is waiting for. A message behind other work goes back
   * to the composer, and that work carries on.
   */
  cancelActiveTurn(): OperationResult {
    if (this.waiting.size) for (const reply of this.waiting) reply.abort();
    else this.activeTurn?.abort();
    return { success: true };
  }

  async destroy(): Promise<void> {
    this.stopping = true;
    this.endHold();
    this.activeTurn?.abort();
    // An event may already have executed tools. Finish and persist that turn
    // before unloading its extension; leave unstarted jobs for the next launch.
    await this.turnQueue;
  }

  schedulePendingEventTurns(): Promise<void> {
    if (this.stopping || !this.backgroundReady()) return Promise.resolve();
    this.eventScanRequested = true;
    if (this.pendingEventRun) return this.pendingEventRun;

    this.pendingEventRun = this.runPendingEventTurns();
    return this.pendingEventRun;
  }

  private async runPendingEventTurns(): Promise<void> {
    // Jobs that failed wait for a later call.
    const failed = new Set<string>();
    let more = true;
    while (more)
      more = await this.enqueueTurn(() => this.runEventTurnBatch(failed));
  }

  /** Resolves to whether jobs remain because a reply to the user goes first. */
  private async runEventTurnBatch(failed: Set<string>): Promise<boolean> {
    try {
      // A publish can race the last empty read. Recheck before relinquishing
      // the worker.
      while (this.eventScanRequested && !this.stopping && !this.waiting.size) {
        this.eventScanRequested = false;
        await this.processPendingEventTurns(failed);
      }
    } catch (error) {
      this.reportError(error);
    }
    if (this.eventScanRequested && !this.stopping) return true;
    this.pendingEventRun = null;
    return false;
  }

  private async processPendingEventTurns(failed: Set<string>): Promise<void> {
    while (!this.stopping && this.backgroundReady()) {
      if (this.waiting.size) {
        this.eventScanRequested = true;
        return;
      }
      const data = await this.storage.read();
      if (this.stopping || !this.backgroundReady()) return;
      const now = Date.now();
      const activeIds = new Set(
        data.pendingAgentTurns.map((pending) => pending.triggerEventId),
      );
      for (const id of this.eventFailures.keys()) {
        if (!activeIds.has(id)) this.eventFailures.delete(id);
      }
      const job = data.pendingAgentTurns.find((pending) => {
        if (failed.has(pending.triggerEventId)) return false;
        const failure = this.eventFailures.get(pending.triggerEventId);
        return !failure || now >= failure.retryAfter;
      });
      if (!job) return;

      const trigger = data.conversation.find(
        (entry): entry is AgentConversationEvent =>
          isAgentConversationEvent(entry) && entry.id === job.triggerEventId,
      );
      if (!trigger) {
        // Nothing is left to resume, so retrying can never succeed.
        await this.storage.update((draft) => {
          draft.pendingAgentTurns = draft.pendingAgentTurns.filter(
            (pending) => pending.triggerEventId !== job.triggerEventId,
          );
        });
        this.reportError(
          new Error(
            `Pending agent turn references missing event '${job.triggerEventId}'`,
          ),
        );
        continue;
      }

      // A previous run may have reached a remote tool before losing the reply.
      // Its side effects cannot safely be inferred from the connection state.
      const uncertain = data.conversation.some(
        (entry) =>
          isToolExecution(entry) &&
          entry.origin.type === "event" &&
          entry.origin.eventId === trigger.id &&
          (entry.outcome.status !== "completed" ||
            (!entry.outcome.result.success &&
              !entry.outcome.result.retryable &&
              !entry.outcome.result.noEffect)),
      );
      if (uncertain) {
        await this.storage.update((draft) => {
          if (isScheduledRun(trigger)) finishRun(draft, trigger, Date.now());
          draft.pendingAgentTurns = draft.pendingAgentTurns.filter(
            (p) => p.triggerEventId !== trigger.id,
          );
        });
        this.reportError(
          new Error("Check the previous action before repeating it."),
          { event: trigger, dropped: true },
        );
        continue;
      }
      const abort = new AbortController();
      this.activeTurn = abort;
      let outcome: Awaited<ReturnType<AgentRunner["runEventTurn"]>>;
      try {
        const { runner, key } = await this.agent.create();
        if (this.stopping || !this.backgroundReady()) return;
        outcome = await runner.runEventTurn(
          key,
          conversationForTurn(data, trigger),
          trigger,
          abort.signal,
        );
      } catch (error) {
        failed.add(job.triggerEventId);
        const previous = this.eventFailures.get(job.triggerEventId);
        const count = (previous?.count ?? 0) + 1;
        if (count >= ChatApplicationService.MAX_EVENT_RETRIES) {
          this.eventFailures.delete(job.triggerEventId);
          await this.storage.update((draft) => {
            if (isScheduledRun(trigger)) finishRun(draft, trigger, Date.now());
            draft.pendingAgentTurns = draft.pendingAgentTurns.filter(
              (pending) => pending.triggerEventId !== trigger.id,
            );
          });
          this.reportError(error, { event: trigger, dropped: true });
        } else {
          const backoffStep = count - 2;
          const delay =
            backoffStep > 0
              ? ChatApplicationService.EVENT_RETRY_BASE_MS *
                2 ** (backoffStep - 1)
              : 0;
          this.eventFailures.set(job.triggerEventId, {
            count,
            retryAfter: delay > 0 ? Date.now() + delay : 0,
          });
          this.reportError(error, { event: trigger, dropped: false });
        }
        continue;
      } finally {
        if (this.activeTurn === abort) this.activeTurn = null;
      }
      this.eventFailures.delete(job.triggerEventId);
      // An aborted turn reports silence without having reached a decision.
      const interrupted =
        abort.signal.aborted && outcome.disposition === "silent";
      // Shutdown leaves the interrupted event for the next launch.
      if (interrupted && this.stopping) return;
      const completed = await this.storage.update((draft) => {
        if (outcome.disposition === "respond") {
          draft.conversation.push({
            id: globalThis.crypto.randomUUID(),
            role: "assistant",
            content: outcome.content,
            ...(outcome.sources ? { sources: outcome.sources } : {}),
          });
        }
        if (
          !interrupted &&
          trigger.kind === "app-event" &&
          trigger.type === "app.onboarding"
        ) {
          draft.experience.introduced = true;
        }
        if (isScheduledRun(trigger)) finishRun(draft, trigger, Date.now());
        draft.pendingAgentTurns = draft.pendingAgentTurns.filter(
          (pending) => pending.triggerEventId !== trigger.id,
        );
      });

      const saved = new Set(data.conversation.map(({ id }) => id));
      if (
        outcome.disposition === "respond" ||
        completed.conversation.some(
          (entry) => isConversationView(entry) && !saved.has(entry.id),
        )
      ) {
        this.publishConversation(completed.conversation);
      }
      if (isScheduledRun(trigger))
        await this.scheduledRuns
          ?.finished(
            trigger,
            outcome.disposition === "respond" ? outcome.content : undefined,
          )
          .catch(this.reportError);
    }
  }

  private async appendAssistantResponse(
    response: AgentResponse,
    id: string,
  ): Promise<readonly ConversationEntry[]> {
    const trimmed = response.content.trim();
    if (!trimmed) throw new Error("The agent returned an empty response");

    const data = await this.storage.update((draft) => {
      draft.conversation.push({
        ...response,
        id,
        role: "assistant",
        content: trimmed,
      });
    });
    return data.conversation;
  }

  private publishConversation(
    conversation: readonly ConversationEntry[],
  ): void {
    this.conversationChanged(projectVisibleConversation(conversation));
  }

  private enqueueTurn<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.turnQueue.then(operation, operation);
    this.turnQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
