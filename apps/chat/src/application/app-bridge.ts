import type { JsonValue } from "@vokality/ragdoll-extensions";
import { z } from "zod";
import {
  appContextSchema,
  appResourceUriSchema,
  appToolCallSchema,
  type AppContext,
  type AppToolCall,
  type ConversationApp,
} from "../../shared/conversation-app";

/** MCP Apps messages between Lumen and one app (SEP-1865). */
const PROTOCOL_VERSION = "2026-01-26";

const messageSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});
const linkSchema = z.object({ url: z.url({ protocol: /^https$/ }) });
const textSchema = z.object({ type: z.literal("text"), text: z.string() });
const draftSchema = z.object({
  content: z.union([textSchema, z.array(textSchema).min(1)]),
});
const sizeSchema = z.object({ height: z.number().positive() });
const toolCallParamsSchema = z
  .object({
    name: appToolCallSchema.shape.name,
    arguments: appToolCallSchema.shape.arguments.optional(),
  })
  .transform(({ name, arguments: args = {} }) => ({ name, arguments: args }));
const resourceParamsSchema = z.object({ uri: appResourceUriSchema });
const contextParamsSchema = z
  .object({
    content: appContextSchema.shape.content,
    structuredContent: appContextSchema.shape.structuredContent,
  })
  .pipe(appContextSchema);

type RequestId = string | number;
export type OutgoingAppMessage = { jsonrpc: "2.0" } & (
  | { method: string; params: JsonValue; id?: RequestId }
  | { id: RequestId; result: JsonValue }
  | { id: RequestId; error: { code: number; message: string } }
);

/** How Lumen describes itself to an app. */
export interface AppEnvironment {
  locale: string;
  timeZone: string;
  width: number;
  maxHeight: number;
}

/** What an app can ask for. A rejected request tells the app why. */
export interface AppHost {
  send(message: OutgoingAppMessage): void;
  resize(height: number): void;
  callTool(call: AppToolCall): Promise<JsonValue>;
  readResource(uri: string): Promise<JsonValue>;
  openLink(url: string): Promise<void>;
  /** Offers a message for the user to send. */
  draft(text: string): void;
  updateContext(context: AppContext): Promise<void>;
}

export class AppBridge {
  private started = false;

  private readonly app: ConversationApp;
  private readonly environment: AppEnvironment;
  private readonly host: AppHost;

  constructor(
    app: ConversationApp,
    environment: AppEnvironment,
    host: AppHost,
  ) {
    this.app = app;
    this.environment = environment;
    this.host = host;
  }

  /** Handle one message from the app's frame. */
  async receive(data: unknown): Promise<void> {
    const { data: message } = messageSchema.safeParse(data);
    if (!message) return;
    const { id, method, params } = message;
    if (id === undefined) {
      this.notified(method, params);
      return;
    }
    let result: JsonValue | undefined;
    try {
      result = await this.request(method, params);
    } catch (error) {
      this.fail(
        id,
        error instanceof z.ZodError ? -32602 : -32000,
        error instanceof z.ZodError
          ? z.prettifyError(error)
          : error instanceof Error
            ? error.message
            : String(error),
      );
      return;
    }
    if (result === undefined)
      this.fail(id, -32601, `Lumen does not support ${method}`);
    else this.host.send({ jsonrpc: "2.0", id, result });
  }

  get isStarted(): boolean {
    return this.started;
  }

  /** Lets the app save its work before its frame goes away. */
  close(reason: string): boolean {
    if (!this.started) return false;
    this.host.send({
      jsonrpc: "2.0",
      id: "teardown",
      method: "ui/resource-teardown",
      params: { reason },
    });
    return true;
  }

  private notified(method: string, params: unknown): void {
    if (method === "ui/notifications/initialized" && !this.started) {
      this.started = true;
      this.notify("ui/notifications/tool-input", {
        arguments: this.app.arguments,
      });
      this.notify("ui/notifications/tool-result", this.app.result);
    } else if (method === "ui/notifications/size-changed") {
      const { data } = sizeSchema.safeParse(params);
      if (data) this.host.resize(data.height);
    }
  }

  /** Undefined when Lumen does not know the method. */
  private async request(
    method: string,
    params: unknown,
  ): Promise<JsonValue | undefined> {
    switch (method) {
      case "ui/initialize":
        return this.describeHost();
      case "ping":
        return {};
      case "tools/call":
        return this.host.callTool(toolCallParamsSchema.parse(params));
      case "resources/read":
        return this.host.readResource(resourceParamsSchema.parse(params).uri);
      case "ui/open-link":
        await this.host.openLink(linkSchema.parse(params).url);
        return {};
      case "ui/message": {
        const { content } = draftSchema.parse(params);
        this.host.draft(
          [content]
            .flat()
            .map(({ text }) => text)
            .join("\n"),
        );
        return {};
      }
      case "ui/update-model-context":
        await this.host.updateContext(contextParamsSchema.parse(params));
        return {};
      case "ui/request-display-mode":
        // Apps stay in the conversation. The answer is the mode in use.
        return { mode: "inline" };
      default:
        return undefined;
    }
  }

  private describeHost(): JsonValue {
    const { locale, timeZone, width, maxHeight } = this.environment;
    return {
      protocolVersion: PROTOCOL_VERSION,
      hostInfo: { name: "Lumen", version: "1.0.0" },
      hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {} },
      hostContext: {
        toolInfo: { tool: this.app.tool },
        theme: "light",
        displayMode: "inline",
        availableDisplayModes: ["inline"],
        containerDimensions: { width, maxHeight },
        locale,
        timeZone,
        platform: "desktop",
      },
    };
  }

  private notify(method: string, params: JsonValue): void {
    this.host.send({ jsonrpc: "2.0", method, params });
  }

  private fail(id: RequestId, code: number, message: string): void {
    this.host.send({ jsonrpc: "2.0", id, error: { code, message } });
  }
}
