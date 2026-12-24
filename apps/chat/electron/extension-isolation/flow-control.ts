import type { RpcPort } from "./rpc.js";

interface Allowance {
  messages: number;
  size: number;
}

/** What an extension may send before the app has read any of it. */
const FULL: Allowance = { messages: 3_750, size: 24_000_000 };
/** What the app adds after that, every `REFILL_MS`. */
const REFILL: Allowance = { messages: 75, size: 600_000 };
const REFILL_MS = 100;
/** Enough for everything an extension may save. */
const MESSAGE_LIMIT = 12_000_000;

/**
 * The app's end. It tells the process each time how much more it may send.
 * Neither side goes by the clock, so a process that keeps to this never sends
 * too much, however long the app was busy.
 */
export function limitMessages(port: RpcPort): RpcPort & { close(): void } {
  const left = { ...FULL };
  let timer: ReturnType<typeof setTimeout> | undefined;

  function refill(): void {
    timer = undefined;
    const messages = Math.min(REFILL.messages, FULL.messages - left.messages);
    const size = Math.min(REFILL.size, FULL.size - left.size);
    left.messages += messages;
    left.size += size;
    port.send(JSON.stringify([messages, size]));
    if (left.messages < FULL.messages || left.size < FULL.size) refillSoon();
  }
  function refillSoon(): void {
    timer ??= setTimeout(refill, REFILL_MS);
  }

  return {
    send: (text) => port.send(text),
    receive: (listener) =>
      port.receive((text) => {
        left.messages -= 1;
        left.size -= text.length;
        refillSoon();
        listener(text);
      }),
    close: () => clearTimeout(timer),
  };
}

/** The extension's end. Messages over the allowance wait, in order. */
export function paceMessages(port: RpcPort): RpcPort {
  const left = { ...FULL };
  let waiting: string[] = [];

  function flush(): void {
    let sent = 0;
    for (const text of waiting) {
      if (left.messages < 1 || left.size < text.length) break;
      left.messages -= 1;
      left.size -= text.length;
      port.send(text);
      sent += 1;
    }
    waiting = waiting.slice(sent);
  }

  return {
    send(text) {
      if (text.length > MESSAGE_LIMIT)
        throw new Error("This is too large to send to Lumen.");
      waiting.push(text);
      if (waiting.length === 1) flush();
    },
    receive: (listener) =>
      port.receive((text) => {
        // Calls and answers are objects. Only an allowance is a list.
        if (!text.startsWith("[")) {
          listener(text);
          return;
        }
        const [messages, size]: [number, number] = JSON.parse(text);
        left.messages += messages;
        left.size += size;
        flush();
      }),
  };
}
