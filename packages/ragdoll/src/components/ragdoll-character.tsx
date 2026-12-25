import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactElement,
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

export function RagdollCharacter(props: RagdollCharacterProps): ReactElement {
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
  const controllerRef = useRef<CharacterController | null>(null);
  const sceneRef = useRef<CharacterScene | null>(null);
  const drawnVersionRef = useRef(-1);
  const themeRef = useRef(theme);
  const reportSubscriberError = useEffectEvent(onEventSubscriberError);

  // Create and destroy the controller symmetrically inside a layout effect so
  // React 19 Strict Mode simulated unmounts never leave a destroyed instance
  // retained in state.
  useLayoutEffect(() => {
    const controller = new CharacterController({
      themeId: themeRef.current.id,
      theme: themeRef.current,
      variantId: variant,
      onEventSubscriberError: (error) => reportSubscriberError(error),
    });
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [variant]);

  useLayoutEffect(() => {
    themeRef.current = theme;
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setTheme(theme);
    const scene = sceneRef.current;
    if (!scene) return;
    drawnVersionRef.current = controller.getRenderVersion();
    scene.draw(computeRenderData(controller));
  }, [theme]);

  useLayoutEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (still) {
      controller.setIdleEnabled(false);
      return;
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => controller.setIdleEnabled(idle && !motion.matches);
    sync();
    motion.addEventListener("change", sync);
    return () => motion.removeEventListener("change", sync);
  }, [still, idle]);

  useLayoutEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    onControllerReady?.(controller);
  }, [onControllerReady]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const controller = controllerRef.current;
    if (!canvas || !controller) return;
    const scene = new CharacterScene(canvas);
    sceneRef.current = scene;
    const drawCurrent = () => {
      drawnVersionRef.current = controller.getRenderVersion();
      scene.draw(computeRenderData(controller));
    };
    const resize = () => {
      // Use layout dimensions while the portrait scales into a card.
      scene.setSize(canvas.clientWidth, canvas.clientHeight);
      drawCurrent();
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
      const displayChanged = scene.syncDisplay();
      if (
        !displayChanged &&
        controller.getRenderVersion() === drawnVersionRef.current
      ) {
        return;
      }
      drawCurrent();
    };
    if (!still) frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      sceneRef.current = null;
      drawnVersionRef.current = -1;
    };
  }, [canvasRef, still]);

  return null;
}
