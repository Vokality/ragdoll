import { expect, it } from "bun:test";
import { createOperationQueue } from "../src/index.js";

it("continues after a failed write and drains only in-flight work on close", async () => {
  const queue = createOperationQueue();
  const started = Promise.withResolvers<void>();
  const write = Promise.withResolvers<string>();
  const failed = queue.enqueue(() => {
    throw new Error("write failed");
  });
  const active = queue.enqueue(() => {
    started.resolve();
    return write.promise;
  });
  const queued = queue.enqueue(() => "stale");
  await expect(failed).rejects.toThrow("write failed");
  await started.promise;
  let closed = false;
  const closing = queue.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  expect(closed).toBe(false);
  write.resolve("saved");
  expect(await active).toBe("saved");
  await expect(queued).rejects.toThrow("unloaded");
  await closing;
  expect(closed).toBe(true);
  await expect(queue.enqueue(() => "late")).rejects.toThrow("unloaded");
});
