import type { RenderData } from "../../components/render-data";
import type {
  EyeState,
  EyebrowState,
  MouthState,
} from "../../models/ragdoll-geometry";
import { Paint, cream, ink, teal } from "./paint";

function eye(
  p: Paint,
  state: EyeState,
  brow: EyebrowState,
  data: RenderData,
  side: number,
) {
  const { ctx } = p;
  const { eyes } = data.currentTheme.colors;
  const robot = data.appearance.kind === "robot";
  const line = robot ? "#7affed" : ink;
  const x = (side * data.dims.eyeSpacing) / 2;
  const height = state.openness * (1 - state.squint * 0.5);
  ctx.save();
  ctx.translate(x, 4);
  if (height < 0.18 || (state.squint > 0.5 && state.openness < 0.6)) {
    ctx.beginPath();
    ctx.moveTo(-11, 2);
    ctx.quadraticCurveTo(0, -9, 11, 2);
    ctx.strokeStyle = line;
    ctx.lineWidth = 4.5;
    ctx.stroke();
  } else {
    ctx.save();
    ctx.translate(state.pupilOffset.x, state.pupilOffset.y);
    ctx.scale(data.dims.eyeWidth / 28, (height * data.dims.eyeHeight) / 18);
    if (robot) {
      p.box(-8, -13, 16, 26, 8, line, ink, 0);
      p.oval(-2, -7, 3, 3, "white");
    } else {
      p.oval(0, 0, 11.5, 14, ink);
      p.oval(0, 2, 9, 10, eyes.irisDark);
      p.oval(
        0,
        -1,
        Math.min(10, 8 * state.pupilSize),
        Math.min(12, 10 * state.pupilSize),
        ink,
      );
      p.oval(-3.5, -5, 4, 4, eyes.white);
      p.oval(4, 4, 1.9, 1.9, eyes.white);
      if (data.appearance.hairStyle === "puffs") {
        ctx.scale(side, 1);
        p.path("M7 -7 Q14 -7 15 -11", null, ink, 3);
      }
    }
    ctx.restore();
  }
  ctx.translate(0, -22);
  ctx.rotate(-brow.rotation);
  ctx.scale(side, 1);
  ctx.beginPath();
  ctx.moveTo(-9, -brow.innerY * 0.75);
  ctx.quadraticCurveTo(0, -5 - brow.arcY * 0.7, 10, -brow.outerY * 0.75);
  ctx.lineWidth = data.dims.eyebrowThickness;
  ctx.strokeStyle = line;
  ctx.stroke();
  ctx.restore();
}

function mouth(p: Paint, state: MouthState, data: RenderData) {
  const { ctx } = p;
  const robot = data.appearance.kind === "robot";
  const gap = Math.max(0, state.lowerLipTop - state.upperLipBottom - 2);
  const opening = Math.min(22, gap * 2.15);
  const width = state.width * data.dims.mouthWidth * 0.34;
  const curve = 5 + state.cornerPull * (state.cornerPull < 0 ? 21 : 12);
  ctx.save();
  ctx.translate(state.skew * 15, robot ? 23 : 34);
  const shape = new Path2D();
  shape.moveTo(-width, -curve * 0.45);
  shape.quadraticCurveTo(
    0,
    curve * 0.85 - opening * 0.65,
    width,
    -curve * 0.45,
  );
  shape.quadraticCurveTo(
    0,
    curve * 0.85 + opening * 1.35,
    -width,
    -curve * 0.45,
  );
  ctx.fillStyle = ink;
  ctx.fill(shape);
  ctx.lineWidth = 3.7;
  ctx.strokeStyle = robot ? "#7affed" : ink;
  ctx.stroke(shape);
  if (opening > 2) {
    ctx.clip(shape);
    p.oval(
      0,
      curve * 0.2 + opening * 0.78,
      width * 0.72,
      opening * 0.48,
      robot ? teal : "#ff7b90",
    );
    if (state.cornerPull > 0.3)
      p.oval(
        0,
        -opening * 0.38,
        width * 0.8,
        6,
        data.currentTheme.colors.teeth,
      );
  }
  ctx.restore();
}

export function drawFace(p: Paint, data: RenderData): void {
  const { expression: e, appearance } = data;
  const robot = appearance.kind === "robot";
  const blush = robot ? "#ff809d" : "#ff777f99";
  p.mirror(() => {
    p.oval(robot ? 49 : 53, 22, 10 + e.cheekPuff * 9, robot ? 4 : 6, blush);
    if (appearance.kind === "human" && appearance.outfit === "hoodie") {
      p.oval(48, 21, 1.7, 1.7, "#a94834");
      p.oval(55, 24, 1.5, 1.5, "#a94834");
      p.oval(59, 19, 1.4, 1.4, "#a94834");
    }
  });
  // The character's right eye is on the viewer's left.
  eye(p, e.rightEye, e.rightEyebrow, data, -1);
  eye(p, e.leftEye, e.leftEyebrow, data, 1);
  if (appearance.outfit === "lab-coat") {
    p.mirror(() => {
      p.oval(34, 5, 24, 23, "#d8faff21", ink, 4);
      p.path("M50 -5 Q46 -11 40 -11", null, "#fff", 3);
      p.path("M58 0 L75 -4", null, ink, 4);
    });
    p.path("M-10 4 Q0 -2 10 4", null, ink, 4);
  }
  if (appearance.kind === "red-panda") {
    p.path("M-9 14 C-9 9 9 9 9 14 Q0 27 -9 14Z", ink, ink, 2);
    p.oval(-2, 13, 3, 1.3, cream);
  } else if (!robot) {
    p.oval(0, 16 - e.noseScrunch * 6, 5, 3, "#a43d3f66");
  }
  if (appearance.mustacheStyle !== "none") {
    const mustachePath =
      appearance.mustacheStyle === "thin"
        ? "M0 24 Q-11 20 -22 25 Q-11 26 0 24 Q11 26 22 25 Q11 20 0 24Z"
        : appearance.mustacheStyle === "handlebar"
          ? "M0 23 Q-11 17 -22 23 Q-27 25 -26 19 Q-22 28 -11 27 Q-4 27 0 23 Q4 27 11 27 Q22 28 26 19 Q27 25 22 23 Q11 17 0 23Z"
          : "M0 23 Q-10 16 -23 24 Q-11 29 0 23 Q11 29 23 24 Q10 16 0 23Z";
    p.path(mustachePath, data.currentTheme.colors.hair.dark, ink, 1.5);
  }
  mouth(p, e.mouth, data);
}
