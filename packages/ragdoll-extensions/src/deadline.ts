/** The operation did not settle in time. It may still be running. */
export class DeadlineError extends Error {
  override readonly name = "DeadlineError";
}

/** Settle with `operation`, or reject once `ms` have passed. */
export function withDeadline<T>(
  operation: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new DeadlineError(message)), ms);
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
