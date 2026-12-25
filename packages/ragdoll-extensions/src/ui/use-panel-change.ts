import {
  createContext,
  useContext,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type Context,
  type RefObject,
} from "react";
import type { PanelChange } from "../slots.js";

export const PanelMotion: Context<boolean> = createContext(true);

type AnimateChange = (nodes: Element[]) => Animation[];

/** A mounted panel observes edits. Opening a snapshot must never replay one. */
export function usePanelChange<T extends Element>(
  change: PanelChange | undefined,
  animate: AnimateChange,
): RefObject<T | null> {
  const enabled = useContext(PanelMotion);
  const root = useRef<T>(null);
  const previous = useRef(change?.revision);
  const revision = change?.revision;
  // Slot snapshots can be cloned across IPC without a new edit.
  const readIds = useEffectEvent(() => change?.ids ?? []);
  useLayoutEffect(() => {
    const unchanged = previous.current === revision;
    previous.current = revision;
    if (!enabled || unchanged || !root.current || revision === undefined)
      return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches) return;
    const targets = new Map(
      Array.from(
        root.current.querySelectorAll("[data-change-id]"),
        (node) => [node.getAttribute("data-change-id"), node] as const,
      ),
    );
    const nodes: Element[] = [];
    for (const id of new Set(readIds())) {
      const node = targets.get(id);
      if (node) nodes.push(node);
    }
    const animations = animate(nodes);
    const cancel = () => animations.forEach((animation) => animation.cancel());
    motion.addEventListener("change", cancel);
    return () => {
      motion.removeEventListener("change", cancel);
      cancel();
    };
  }, [enabled, revision, animate]);
  return root;
}
