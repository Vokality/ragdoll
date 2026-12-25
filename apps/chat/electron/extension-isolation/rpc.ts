import { DeadlineError } from "@vokality/ragdoll-extensions";
import { z } from "zod";

/** One operation the other side offers, with the shapes both sides agree on. */
export interface RpcMethod<Params, Result> {
  name: string;
  params: z.ZodType<Params>;
  result: z.ZodType<Result>;
}

/** Carries JSON text, so its size is known before anyone reads it. */
export interface RpcPort {
  send(text: string): void;
  receive(listener: (text: string) => void): void;
}

export interface RpcCallOptions {
  /** Asks the other side to stop. It may still answer with what it finished. */
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Of the mistakes in one message. The first few say what is wrong with it. */
const REPORTED_MISTAKES = 5;
/** How long a stopped call may take to answer before nobody waits for it. */
const STOPPED_CALL_MS = 2_000;
/** Enough for everything an extension may save in one call. */
export const MAX_MESSAGE_LENGTH = 12_000_000;
/** How many unanswered calls one side may keep open at once. */
export const MAX_INBOUND_CALLS = 1_024;
/** Keeps an error frame well under `MAX_MESSAGE_LENGTH` so a failed call always settles. */
const MAX_ERROR_LENGTH = 32_000;

const messageSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("call"),
    id: z.int(),
    method: z.string(),
    params: z.unknown().optional(),
  }),
  z.object({
    kind: z.literal("result"),
    id: z.int(),
    value: z.unknown().optional(),
  }),
  z.object({ kind: z.literal("error"), id: z.int(), message: z.string() }),
  z.object({ kind: z.literal("cancel"), id: z.int() }),
]);
type RpcMessage = z.input<typeof messageSchema>;

interface PendingCall {
  settle(value: unknown): void;
  fail(error: Error): void;
}

type Serve = (params: unknown, signal: AbortSignal) => Promise<unknown>;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Functions and class instances cannot leave a process, and nothing that
 * receives this could use them. Errors keep their message.
 */
function encode(message: RpcMessage): string {
  return JSON.stringify(message, (_key, entry: unknown) =>
    entry instanceof Error ? entry.message : entry,
  );
}

/** Calls in both directions over one port. Everything that arrives is checked. */
export class RpcPeer {
  private readonly pending = new Map<number, PendingCall>();
  private readonly running = new Map<number, AbortController>();
  private readonly methods = new Map<string, Serve>();
  private closed: Error | null = null;
  private lastId = 0;

  private readonly port: RpcPort;
  private readonly reportUnreadable: (error: unknown) => void;
  private readonly onValidMessage?: () => void;

  constructor(
    port: RpcPort,
    reportUnreadable: (error: unknown) => void,
    onValidMessage?: () => void,
  ) {
    this.port = port;
    this.reportUnreadable = reportUnreadable;
    this.onValidMessage = onValidMessage;
    port.receive((text) => this.receive(text));
  }

  serve<Params, Result>(
    method: RpcMethod<Params, Result>,
    handler: (params: Params, signal: AbortSignal) => Result | Promise<Result>,
  ): void {
    this.methods.set(method.name, async (params, signal) =>
      handler(this.read(method.name, method.params, params), signal),
    );
  }

  call<Params, Result>(
    method: RpcMethod<Params, Result>,
    params: Params,
    { signal, timeoutMs }: RpcCallOptions = {},
  ): Promise<Result> {
    if (this.closed) return Promise.reject(this.closed);
    if (signal?.aborted) return Promise.reject(stopReason(signal));
    const id = (this.lastId += 1);
    return new Promise<unknown>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        this.pending.delete(id);
      };
      const fail = (error: Error) => {
        finish();
        reject(error);
      };
      const stop = () => {
        this.send({ kind: "cancel", id });
        clearTimeout(timer);
        timer = setTimeout(() => fail(stopReason(signal)), STOPPED_CALL_MS);
      };
      signal?.addEventListener("abort", stop, { once: true });
      if (timeoutMs !== undefined)
        timer = setTimeout(() => {
          this.send({ kind: "cancel", id });
          fail(new DeadlineError("The extension did not respond in time."));
        }, timeoutMs);
      this.pending.set(id, {
        settle: (value) => {
          finish();
          resolve(value);
        },
        fail,
      });
      try {
        const encoded = encode({
          kind: "call",
          id,
          method: method.name,
          params,
        });
        if (encoded.length > MAX_MESSAGE_LENGTH)
          throw new Error("This is too large to send to Lumen.");
        this.port.send(encoded);
      } catch (error) {
        // The parameters hold something too large or that cannot leave this process.
        fail(new Error(errorMessage(error)));
      }
    }).then((value) => this.read(method.name, method.result, value));
  }

  /** The other side learns what is wrong, and this side that it happened. */
  private read<T>(name: string, schema: z.ZodType<T>, value: unknown): T {
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    const issues = result.error.issues.slice(0, REPORTED_MISTAKES);
    const error = new Error(
      `'${name}' got something unreadable: ${z.prettifyError({ issues })}`,
    );
    this.reportUnreadable(error);
    throw error;
  }

  /** Fail everything outstanding. Later calls fail the same way. */
  close(reason: Error): void {
    if (this.closed) return;
    this.closed = reason;
    for (const { fail } of [...this.pending.values()]) fail(reason);
    for (const abort of this.running.values()) abort.abort(reason);
    this.running.clear();
  }

  private receive(text: string): void {
    if (this.closed) return;
    if (text.length > MAX_MESSAGE_LENGTH) {
      this.reportUnreadable(
        new Error(
          `Message of ${text.length} characters exceeds limit of ${MAX_MESSAGE_LENGTH}.`,
        ),
      );
      return;
    }
    let message: RpcMessage;
    try {
      message = messageSchema.parse(JSON.parse(text));
    } catch (error) {
      this.reportUnreadable(error);
      return;
    }
    this.onValidMessage?.();
    switch (message.kind) {
      case "call":
        if (this.running.size >= MAX_INBOUND_CALLS) {
          this.send({
            kind: "error",
            id: message.id,
            message: "Too many calls are already running.",
          });
          return;
        }
        void this.run(message.id, message.method, message.params);
        return;
      case "cancel":
        this.running.get(message.id)?.abort(new Error("The call was stopped."));
        return;
      // A late answer to an abandoned call finds nothing waiting for it.
      case "result":
        this.pending.get(message.id)?.settle(message.value);
        return;
      case "error":
        this.pending.get(message.id)?.fail(new Error(message.message));
    }
  }

  private async run(id: number, name: string, params: unknown): Promise<void> {
    const abort = new AbortController();
    this.running.set(id, abort);
    try {
      const method = this.methods.get(name);
      if (!method) throw new Error(`Unknown call '${name}'`);
      const value = await method(params, abort.signal);
      if (this.closed) return;
      const encoded = encode({ kind: "result", id, value });
      if (encoded.length > MAX_MESSAGE_LENGTH)
        throw new Error("This is too large to send to Lumen.");
      this.port.send(encoded);
    } catch (error) {
      this.send({
        kind: "error",
        id,
        message: errorMessage(error).slice(0, MAX_ERROR_LENGTH),
      });
    } finally {
      this.running.delete(id);
    }
  }

  private send(message: RpcMessage): void {
    if (this.closed) return;
    try {
      this.port.send(encode(message));
    } catch (error) {
      this.reportUnreadable(error);
    }
  }
}

function stopReason(signal: AbortSignal | undefined): Error {
  const reason: unknown = signal?.reason;
  return reason instanceof Error ? reason : new Error("The call was stopped.");
}
