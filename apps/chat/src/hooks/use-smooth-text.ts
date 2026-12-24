import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from "react";

/** Floor speed so the reveal always reads as motion, never a crawl. */
const MIN_CHARS_PER_SECOND = 40;
/** How quickly the reveal closes the gap to the live buffer. */
const CATCH_UP_SECONDS = 0.6;
/** Each step lays out the whole reply again, so take about 30 a second. */
const STEP_MS = 32;

interface RevealState {
  count: number;
  fraction: number;
}

function subscribeReducedMotion(onStoreChange: () => void): () => void {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", onStoreChange);
  return () => media.removeEventListener("change", onStoreChange);
}

function getReducedMotionSnapshot(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false,
  );
}

/**
 * Reveals `target` progressively so streamed text reads as one steady
 * typewriter instead of network-paced bursts, and keeps draining after the
 * stream closes so short replies don't pop in abruptly.
 *
 * The reveal starts from nothing if the text is `live` when it first appears.
 * Restored history shows in full. Give each message its own component.
 */
export function useSmoothText(target: string, live: boolean): string {
  const reducedMotion = usePrefersReducedMotion();
  const [state, setState] = useState<RevealState>(() => ({
    count: live && !reducedMotion ? 0 : target.length,
    fraction: 0,
  }));

  // Adjust state when the text or motion preference changes
  // (React's documented "adjust state during render" pattern).
  if (
    state.count > target.length ||
    (reducedMotion && state.count < target.length)
  )
    setState({ count: target.length, fraction: 0 });

  const isCaughtUp = state.count >= target.length;

  // A token can arrive more often than the display refreshes. Read the
  // latest length without restarting the clock on each incoming chunk.
  const readLength = useEffectEvent(() => target.length);
  useEffect(() => {
    if (reducedMotion || isCaughtUp) return;

    let frame = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - lastTime < STEP_MS) return;
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      const length = readLength();

      setState((current) => {
        const backlog = length - current.count;
        if (backlog <= 0) return current;

        const speed = Math.max(
          MIN_CHARS_PER_SECOND,
          backlog / CATCH_UP_SECONDS,
        );
        const fraction = current.fraction + speed * dt;
        const advance = Math.floor(fraction);
        return {
          count: Math.min(length, current.count + advance),
          fraction: fraction - advance,
        };
      });
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isCaughtUp, reducedMotion]);

  return target.slice(0, state.count);
}
