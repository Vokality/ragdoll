export interface OperationQueue {
  enqueue<T>(operation: () => T | Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Serialize operations within one activation, including reads that depend on preceding writes. */
export function createOperationQueue(): OperationQueue {
  let tail = Promise.resolve();
  let closed = false;
  function enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = tail.then(() => {
      if (closed) throw new Error("Extension is unloaded");
      return operation();
    });
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  function close() {
    closed = true;
    return tail;
  }
  return { enqueue, close };
}
