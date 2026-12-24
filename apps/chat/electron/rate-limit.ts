/** Allows `burst` uses at once, then one more every `refillMs`. */
export function createRateLimit(
  burst: number,
  refillMs: number,
): () => boolean {
  let available = burst;
  let checkedAt = performance.now();
  return () => {
    const time = performance.now();
    available = Math.min(burst, available + (time - checkedAt) / refillMs);
    checkedAt = time;
    if (available < 1) return false;
    available -= 1;
    return true;
  };
}
