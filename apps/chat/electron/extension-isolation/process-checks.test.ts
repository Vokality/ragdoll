import { afterEach, beforeEach, expect, it, jest } from "bun:test";
import type { RagdollExtension } from "@vokality/ragdoll-extensions";
import { createIsolatedExtension } from "./isolated-extension.js";

const CONTEXT = { instanceId: "test", createdAt: 0 };
const extensions: RagdollExtension[] = [];
beforeEach(() => void jest.useFakeTimers());
afterEach(async () => {
  jest.useRealTimers();
  for (const extension of extensions.splice(0))
    // eslint-disable-next-line react-doctor/async-await-in-loop -- One at a time is clearer in a test.
    await extension.deactivate?.(CONTEXT);
});

/** Lets time pass, and each answer arrive before the next timer. */
async function pass(ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += 5) {
    jest.advanceTimersByTime(5);
    for (let turn = 0; turn < 20; turn += 1)
      // eslint-disable-next-line react-doctor/async-await-in-loop -- Each step can start another.
      await Promise.resolve();
  }
}

const NOTHING = {
  tools: [],
  services: [],
  stateChannels: [],
  slots: [],
  views: [],
  references: [],
};

/** A process that starts at once and then leaves each check to the test. */
async function start(
  checked: (count: number, answer: () => void, say: () => void) => void,
) {
  let stopped: string | undefined;
  let checks = 0;
  const extension = createIsolatedExtension({
    startProcess: () => {
      let end = () => {};
      const ended = new Promise<undefined>((resolve) => {
        end = () => resolve(undefined);
      });
      let deliver: (text: string) => void = () => {};
      const answer = (id: number, value?: object) =>
        queueMicrotask(() =>
          deliver(JSON.stringify({ kind: "result", id, value })),
        );
      return {
        moduleUrl: "",
        ended,
        end: () => end(),
        receive: (listener) => {
          deliver = listener;
        },
        send: (text) => {
          const { id, method } = JSON.parse(text);
          if (method === "activate") answer(id, NOTHING);
          if (method === "deactivate") answer(id);
          if (method === "ping")
            checked(
              (checks += 1),
              () => answer(id),
              () => answer(-1),
            );
        },
      };
    },
    code: { packagePath: "", modulePath: "" },
    manifest: {
      id: "test",
      name: "Test",
      version: "1.0.0",
      requiredCapabilities: [],
      optionalCapabilities: [],
    },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    stopped: ({ message }) => (stopped = message),
    quitting: new AbortController().signal,
    timing: { idleCheckMs: 10, busyCheckMs: 10, checkMs: 30, stopMs: 100 },
  });
  extensions.push(extension);
  await extension.activate({ capabilities: new Set() }, CONTEXT);
  return { stopped: () => stopped, checks: () => checks };
}

it("ends a process that misses two checks in a row", async () => {
  const process = await start(() => {});
  await pass(150);
  expect(process.stopped()).toContain("stopped responding");
  expect(process.checks()).toBe(2);
});

it("keeps a process that misses one check, as after sleep", async () => {
  const process = await start((count, answer) => {
    if (count % 2 === 0) answer();
  });
  await pass(300);
  expect(process.stopped()).toBeUndefined();
  expect(process.checks()).toBeGreaterThan(4);
});

it("keeps a process that is too busy to answer but still sends", async () => {
  const process = await start((_count, _answer, say) => setTimeout(say, 5));
  await pass(300);
  expect(process.stopped()).toBeUndefined();
  expect(process.checks()).toBeGreaterThan(4);
});
