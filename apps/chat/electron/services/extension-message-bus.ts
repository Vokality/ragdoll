import { z } from "zod";
import type { HostIpcBridge } from "@vokality/ragdoll-extensions";

const toolMessageSchema = z.object({
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
});

type MessageListener = (payload: unknown) => void;

function assertOwnedTopic(extensionId: string, topic: string): void {
  if (topic === `extension-tool:${extensionId}`) return;
  if (topic.startsWith(`${extensionId}:`)) return;
  throw new Error(
    `Extension '${extensionId}' cannot use IPC topic '${topic}'. Publish and subscribe only to 'extension-tool:${extensionId}' or topics prefixed with '${extensionId}:'.`,
  );
}

export class ExtensionMessageBus {
  private readonly listeners = new Map<string, Set<MessageListener>>();

  private readonly onToolExecution: (
    name: string,
    args: Record<string, unknown>,
  ) => void;
  private readonly reportError: (error: unknown) => void;

  constructor(
    onToolExecution: (name: string, args: Record<string, unknown>) => void,
    reportError: (error: unknown) => void,
  ) {
    this.onToolExecution = onToolExecution;
    this.reportError = reportError;
  }

  forExtension(extensionId: string): HostIpcBridge {
    return {
      publish: (topic, payload) => {
        assertOwnedTopic(extensionId, topic);
        if (topic === `extension-tool:${extensionId}`) {
          const toolCall = this.parseToolCall(payload);
          this.onToolExecution(toolCall.tool, toolCall.args);
        }
        this.deliver(topic, payload);
      },
      subscribe: (topic, listener) => {
        assertOwnedTopic(extensionId, topic);
        const listeners = this.listeners.get(topic) ?? new Set();
        listeners.add(listener);
        this.listeners.set(topic, listeners);
        return () => {
          listeners.delete(listener);
          if (listeners.size === 0 && this.listeners.get(topic) === listeners) {
            this.listeners.delete(topic);
          }
        };
      },
    };
  }

  /** Host-originated message to whichever extension subscribed to `topic`. */
  deliver(topic: string, payload: unknown): void {
    for (const listener of [...(this.listeners.get(topic) ?? [])]) {
      try {
        listener(payload);
      } catch (error) {
        // One listener must not keep the message from the others.
        this.reportError(error);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }

  private parseToolCall(payload: unknown): {
    tool: string;
    args: Record<string, unknown>;
  } {
    return toolMessageSchema.parse(payload);
  }
}
