import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { getVariant } from "../variants";
import { CharacterController } from "../controllers/character-controller";
import type { RagdollTheme } from "../themes/types";
import { computeRenderData } from "./render-data";
import { frameDeltaSeconds } from "./frame-pacing";
import { CharacterScene } from "../renderers/canvas/character-scene";

interface RagdollCharacterProps {
  onControllerReady?: (controller: CharacterController) => void;
  onEventSubscriberError: (error: unknown) => void;
  theme: RagdollTheme;
  variant: string;
  /** Render a still portrait without starting an animation loop. */
  still?: boolean;
  /** Keep explicit expressions live while pausing autonomous movement. */
  idle?: boolean;
}

const canvasStyle: CSSProperties = {
  display: "block",
  width: "100%",
  height: "100%",
  maxWidth: "320px",
  maxHeight: "380px",
};

export function RagdollCharacter(props: RagdollCharacterProps) {
  // Keep the backing surface through a variant change. Only the controller
  // and its animation loop have a per-variant lifetime.
  const canvasRef = useRef<HTMLCanvasElement>(null);
  return (
    <>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={getVariant(props.variant).name}
        style={canvasStyle}
      />
      <CharacterInstance key={props.variant} canvasRef={canvasRef} {...props} />
    </>
  );
}

function CharacterInstance({
  canvasRef,
  onControllerReady,
  onEventSubscriberError,
  theme,
  variant,
  still = false,
  idle = true,
}: RagdollCharacterProps & { canvasRef: RefObject<HTMLCanvasElement | null> }) {
  const [controller] = useState(
    () =>
      new CharacterController({
        themeId: theme.id,
        variantId: variant,
        onEventSubscriberError,
      }),
  );
  const sceneRef = useRef<CharacterScene | null>(null);
  useLayoutEffect(() => {
    controller.setTheme(theme.id);
    sceneRef.current?.draw(computeRenderData(controller));
  }, [controller, theme.id]);

  useLayoutEffect(() => {
    if (still) {
      controller.setIdleEnabled(false);
      return;
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => controller.setIdleEnabled(idle && !motion.matches);
    sync();
    motion.addEventListener("change", sync);
    return () => motion.removeEventListener("change", sync);
  }, [controller, still, idle]);
  useLayoutEffect(() => {
    onControllerReady?.(controller);
  }, [onControllerReady, controller]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scene = new CharacterScene(canvas);
    sceneRef.current = scene;
    const resize = () => {
      // Use layout dimensions while the portrait scales into a card.
      scene.setSize(canvas.clientWidth, canvas.clientHeight);
      scene.draw(computeRenderData(controller));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    let lastTime = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const deltaTime = frameDeltaSeconds(now, lastTime);
      if (deltaTime === null) return;
      lastTime = now;
      controller.update(deltaTime);
      scene.draw(computeRenderData(controller));
    };
    if (!still) frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      sceneRef.current = null;
    };
  }, [canvasRef, controller, still]);

  useLayoutEffect(() => () => controller.destroy(), [controller]);

  return null;
}
