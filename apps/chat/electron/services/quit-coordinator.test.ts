import { expect, it } from "bun:test";
import { QuitCoordinator } from "./quit-coordinator.js";

/** Later than any promise callback, like the return to Electron's event loop. */
const eventReturned = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 5));

it("holds repeated quit requests until cleanup completes, then permits the final quit", async () => {
  let finishCleanup = () => {};
  const cleanup = new Promise<void>((resolve) => {
    finishCleanup = resolve;
  });
  let cleanupCalls = 0;
  let prevented = 0;
  let quitCalls = 0;
  const coordinator = new QuitCoordinator(
    () => {
      cleanupCalls += 1;
      return cleanup;
    },
    () => {
      quitCalls += 1;
      coordinator.beforeQuit(event);
    },
    () => {
      throw new Error("Unexpected cleanup error");
    },
  );
  const event = {
    preventDefault: () => {
      prevented += 1;
    },
  };
  coordinator.beforeQuit(event);
  coordinator.beforeQuit(event);
  expect(coordinator.isQuitting).toBe(true);
  expect(cleanupCalls).toBe(1);
  expect(quitCalls).toBe(0);
  expect(prevented).toBe(2);
  finishCleanup();
  await eventReturned();
  expect(quitCalls).toBe(1);
  expect(prevented).toBe(2);
});

it("does not ask to quit again before the first quit event has returned", async () => {
  let quitCalls = 0;
  const coordinator = new QuitCoordinator(
    async () => {},
    () => {
      quitCalls += 1;
    },
    () => {
      throw new Error("Unexpected cleanup error");
    },
  );
  coordinator.beforeQuit({ preventDefault() {} });
  // Electron runs every queued promise callback before the event returns.
  await new Promise<void>((resolve) => process.nextTick(resolve));
  for (let callback = 0; callback < 50; callback += 1) await Promise.resolve();
  expect(quitCalls).toBe(0);
  await eventReturned();
  expect(quitCalls).toBe(1);
});

it("reports a failed cleanup and still permits the application to quit", async () => {
  const failure = new Error("Cleanup failed");
  const errors: unknown[] = [];
  let finishQuit = () => {};
  const quit = new Promise<void>((resolve) => {
    finishQuit = resolve;
  });
  const coordinator = new QuitCoordinator(
    async () => {
      throw failure;
    },
    finishQuit,
    (error) => errors.push(error),
  );
  coordinator.beforeQuit({ preventDefault() {} });
  await quit;
  expect(errors).toEqual([failure]);
  let prevented = false;
  coordinator.beforeQuit({
    preventDefault() {
      prevented = true;
    },
  });
  expect(prevented).toBe(false);
});

it("quits even when cleanup never finishes", async () => {
  const errors: unknown[] = [];
  await new Promise<void>((quit) => {
    new QuitCoordinator(
      () => new Promise(() => {}),
      quit,
      (error) => errors.push(error),
      10,
    ).beforeQuit({ preventDefault() {} });
  });
  expect(errors).toHaveLength(1);
});
