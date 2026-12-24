import type { RpcPort } from "../extension-isolation/rpc.js";

/** Two in-memory ports that deliver messages to each other on microtasks. */
export function connectRpcPorts(): [RpcPort, RpcPort] {
  const listeners: ((text: string) => void)[] = [];
  const port = (own: number, other: number): RpcPort => ({
    send: (text) => queueMicrotask(() => listeners[other]?.(text)),
    receive: (listener) => {
      listeners[own] = listener;
    },
  });
  return [port(0, 1), port(1, 0)];
}
