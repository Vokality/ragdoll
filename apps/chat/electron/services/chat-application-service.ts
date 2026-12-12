import { admitQuestion, interruptReply } from "../domain/reply-recovery.js";
import type {
  AgentResponse,
  ChatMessageDto,
  ChatSendResult,
  ChatRequest,
} from "../../shared/conversation.js";
import type { OperationResult } from "../../shared/operation.js";
import {
  isAgentConversationEvent,
  isToolExecution,
  projectVisibleConversation,
  type ConversationEntry,
  type AgentConversationEvent,
} from "../domain/conversation.js";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import type { AgentRunner } from "./agent-service.js";

export interface ConfiguredAgent {
  create(): Promise<{ runner: AgentRunner; key: string }>;
}

export interface ChatEvents {
  streamingText(text: string, messageId: string): void;
  streamEnded(): void;
}

export type ConversationChangedCallback = (
  conversation: ChatMessageDto[],
) => void;

export class ChatApplicationService {
  private turnQueue = Promise.resolve();
  private pendingEventRun: Promise<void> | null = null;
  private eventScanRequested = false;
  private activeTurn: AbortController | null = null;
  private stopping = false;

  constructor(
    private readonly storage: StorageRepository,
    private readonly agent: ConfiguredAgent,
    private readonly conversationChanged: ConversationChangedCallback,
    private readonly reportError: (error: unknown) => void,
    private readonly backgroundReady: () => boolean = () => true,
  ) {}

  async getConversation(): Promise<ChatMessageDto[]> {
    const data = await this.storage.read();
    return projectVisibleConversation(data.conversation);
  }

  clearConversation(): Promise<OperationResult> {
    return this.enqueueTurn(async () => {
      if (this.stopping)
        return { success: false, error: "Application is shutting down" };
      await this.storage.update((draft) => {
        draft.conversation = [];
        draft.pendingAgentTurns = [];
      });
      this.conversationChanged([]);
      return { success: true };
    });
  }

  sendMessage(
    message: ChatRequest,
    events: ChatEvents,
  ): Promise<ChatSendResult> {
    const content = typeof message === "string" ? message.trim() : message;
    if (!content) {
      return Promise.resolve({ success: false, error: "Message is empty" });
    }

    return this.enqueueTurn<ChatSendResult>(async () => {
      if (this.stopping)
        return { success: false, error: "Application is shutting down" };
      const abort = new AbortController();
      this.activeTurn = abort;
      let streamed = "";
      let messageId = globalThis.crypto.randomUUID();
      let assistantSaveStarted = false;
      let saved = false;
      const questionId =
        typeof content === "string"
          ? globalThis.crypto.randomUUID()
          : content.messageId;
      try {
        const data = await this.storage.update((draft) => {
          admitQuestion(draft.conversation, content, questionId);
        });
        saved = true;
        this.publishConversation(data.conversation);

        const { runner, key } = await this.agent.create();
        await runner.runUserTurn(
          key,
          data.conversation.filter(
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
          },
          abort.signal,
        );
        events.streamEnded();
        return { success: true };
      } catch (error) {
        // Preserve visible progress on cancellation and failures without replaying
        // a save whose outcome may be uncertain.
        if (!assistantSaveStarted) {
          try {
            const partial = streamed.trim();
            let conversation: ConversationEntry[];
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
            events.streamEnded();
            this.publishConversation(conversation);
          } catch (persistenceError) {
            this.reportError(persistenceError);
          }
        }
        if (abort.signal.aborted) return { success: true };
        return {
          success: false,
          ...(saved ? { saved: true } : {}),
          error: error instanceof Error ? error.message : String(error),
        };
      } finally {
        if (this.activeTurn === abort) this.activeTurn = null;
      }
    });
  }

  cancelActiveTurn(): OperationResult {
    this.activeTurn?.abort();
    return { success: true };
  }

  async destroy(): Promise<void> {
    this.stopping = true;
    this.activeTurn?.abort();
    // An event may already have executed tools. Finish and persist that turn
    // before unloading its extension; leave unstarted jobs for the next launch.
    await this.turnQueue;
  }

  schedulePendingEventTurns(): Promise<void> {
    if (this.stopping || !this.backgroundReady()) return Promise.resolve();
    this.eventScanRequested = true;
    if (this.pendingEventRun) return this.pendingEventRun;

    this.pendingEventRun = this.enqueueTurn(async () => {
      // A publish can race the last empty read. Recheck before relinquishing
      // the worker, without retrying failed jobs in the same batch.
      const failed = new Set<string>();
      try {
        while (this.eventScanRequested && !this.stopping) {
          this.eventScanRequested = false;
          await this.processPendingEventTurns(failed);
        }
      } catch (error) {
        this.reportError(error);
      } finally {
        this.pendingEventRun = null;
      }
    });
    return this.pendingEventRun;
  }

  private async processPendingEventTurns(failed: Set<string>): Promise<void> {
    while (!this.stopping && this.backgroundReady()) {
      const data = await this.storage.read();
      if (this.stopping || !this.backgroundReady()) return;
      const job = data.pendingAgentTurns.find(
        (pending) => !failed.has(pending.triggerEventId),
      );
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
          (entry.outcome.status === "started" ||
            (!entry.outcome.result.success && !entry.outcome.result.retryable)),
      );
      if (uncertain) {
        await this.storage.update((draft) => {
          draft.pendingAgentTurns = draft.pendingAgentTurns.filter(
            (p) => p.triggerEventId !== trigger.id,
          );
        });
        this.reportError(
          new Error("Check the previous action before repeating it."),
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
          data.conversation,
          trigger,
          abort.signal,
        );
      } catch (error) {
        failed.add(job.triggerEventId);
        this.reportError(error);
        continue;
      } finally {
        if (this.activeTurn === abort) this.activeTurn = null;
      }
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
        draft.pendingAgentTurns = draft.pendingAgentTurns.filter(
          (pending) => pending.triggerEventId !== trigger.id,
        );
      });

      if (outcome.disposition === "respond") {
        this.publishConversation(completed.conversation);
      }
    }
  }

  private async appendAssistantResponse(
    response: AgentResponse,
    id: string,
  ): Promise<ConversationEntry[]> {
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
