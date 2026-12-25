import type { RenderData } from "../../components/render-data";
import type {
  EyeState,
  EyebrowState,
  FaceDimensions,
  MouthState,
} from "../../models/ragdoll-geometry";
import type { RagdollTheme } from "../../themes/types";
import { drawStance, drawTorso, tipFromHips } from "./body";
import { drawFace } from "./face";
import { drawHuman, drawPanda, drawRobot } from "./heads";
import { Paint } from "./paint";

function isSameEye(a: EyeState, b: EyeState): boolean {
  return (
    Object.is(a.openness, b.openness) &&
    Object.is(a.pupilSize, b.pupilSize) &&
    Object.is(a.squint, b.squint) &&
    Object.is(a.pupilOffset.x, b.pupilOffset.x) &&
    Object.is(a.pupilOffset.y, b.pupilOffset.y)
  );
}

function isSameEyebrow(a: EyebrowState, b: EyebrowState): boolean {
  return (
    Object.is(a.innerY, b.innerY) &&
    Object.is(a.arcY, b.arcY) &&
    Object.is(a.outerY, b.outerY) &&
    Object.is(a.rotation, b.rotation)
  );
}

function isSameMouth(a: MouthState, b: MouthState): boolean {
  return (
    Object.is(a.upperLipTop, b.upperLipTop) &&
    Object.is(a.upperLipBottom, b.upperLipBottom) &&
    Object.is(a.upperLipCurve, b.upperLipCurve) &&
    Object.is(a.lowerLipTop, b.lowerLipTop) &&
    Object.is(a.lowerLipBottom, b.lowerLipBottom) &&
    Object.is(a.lowerLipCurve, b.lowerLipCurve) &&
    Object.is(a.width, b.width) &&
    Object.is(a.cornerPull, b.cornerPull) &&
    Object.is(a.skew, b.skew)
  );
}

function isSameDims(a: FaceDimensions, b: FaceDimensions): boolean {
  if (a === b) return true;
  return (
    Object.is(a.headWidth, b.headWidth) &&
    Object.is(a.headHeight, b.headHeight) &&
    Object.is(a.jawWidth, b.jawWidth) &&
    Object.is(a.chinHeight, b.chinHeight) &&
    Object.is(a.eyeWidth, b.eyeWidth) &&
    Object.is(a.eyeHeight, b.eyeHeight) &&
    Object.is(a.eyeSpacing, b.eyeSpacing) &&
    Object.is(a.eyeY, b.eyeY) &&
    Object.is(a.irisRadius, b.irisRadius) &&
    Object.is(a.pupilRadius, b.pupilRadius) &&
    Object.is(a.eyebrowWidth, b.eyebrowWidth) &&
    Object.is(a.eyebrowThickness, b.eyebrowThickness) &&
    Object.is(a.eyebrowY, b.eyebrowY) &&
    Object.is(a.noseWidth, b.noseWidth) &&
    Object.is(a.noseHeight, b.noseHeight) &&
    Object.is(a.noseY, b.noseY) &&
    Object.is(a.mouthWidth, b.mouthWidth) &&
    Object.is(a.mouthY, b.mouthY) &&
    Object.is(a.lipThickness, b.lipThickness) &&
    Object.is(a.earWidth, b.earWidth) &&
    Object.is(a.earHeight, b.earHeight) &&
    Object.is(a.neckWidth, b.neckWidth) &&
    Object.is(a.neckHeight, b.neckHeight)
  );
}

function isSameTheme(a: RagdollTheme, b: RagdollTheme): boolean {
  if (a === b) return true;
  if (a.id !== b.id) return false;
  const ac = a.colors;
  const bc = b.colors;
  return (
    ac.skin.light === bc.skin.light &&
    ac.skin.mid === bc.skin.mid &&
    ac.hair.light === bc.hair.light &&
    ac.hair.mid === bc.hair.mid &&
    ac.hair.dark === bc.hair.dark &&
    ac.eyes.iris === bc.eyes.iris &&
    ac.eyes.irisDark === bc.eyes.irisDark &&
    ac.eyes.pupil === bc.eyes.pupil &&
    ac.eyes.white === bc.eyes.white &&
    ac.lips.upper === bc.lips.upper &&
    ac.lips.upperDark === bc.lips.upperDark &&
    ac.teeth === bc.teeth
  );
}

/** Allocation-free typed equality check for consecutive RenderData snapshots. */
function isSameFrame(a: RenderData | null, b: RenderData): boolean {
  if (a === null) return false;
  if (a === b) return true;
  return (
    Object.is(a.yaw, b.yaw) &&
    Object.is(a.pitch, b.pitch) &&
    Object.is(a.headRoll, b.headRoll) &&
    Object.is(a.breathingOffsetY, b.breathingOffsetY) &&
    Object.is(a.breathingScale, b.breathingScale) &&
    Object.is(a.body.lean, b.body.lean) &&
    Object.is(a.body.dip, b.body.dip) &&
    Object.is(a.body.leftArm, b.body.leftArm) &&
    Object.is(a.body.rightArm, b.body.rightArm) &&
    a.appearance.hairStyle === b.appearance.hairStyle &&
    a.appearance.mustacheStyle === b.appearance.mustacheStyle &&
    a.appearance.kind === b.appearance.kind &&
    a.appearance.outfit === b.appearance.outfit &&
    Object.is(a.expression.cheekPuff, b.expression.cheekPuff) &&
    Object.is(a.expression.noseScrunch, b.expression.noseScrunch) &&
    isSameEye(a.expression.leftEye, b.expression.leftEye) &&
    isSameEye(a.expression.rightEye, b.expression.rightEye) &&
    isSameEyebrow(a.expression.leftEyebrow, b.expression.leftEyebrow) &&
    isSameEyebrow(a.expression.rightEyebrow, b.expression.rightEyebrow) &&
    isSameMouth(a.expression.mouth, b.expression.mouth) &&
    isSameDims(a.dims, b.dims) &&
    isSameTheme(a.currentTheme, b.currentTheme)
  );
}

const heads = { human: drawHuman, robot: drawRobot, "red-panda": drawPanda };

export class CharacterScene {
  private readonly canvas: HTMLCanvasElement;
  private readonly paint: Paint;
  /** Layout size, once known. Until then the canvas keeps its own. */
  private size: { width: number; height: number } | null = null;
  /** What the canvas shows now. */
  private drawn: RenderData | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is unavailable");
    this.paint = new Paint(ctx);
  }

  setSize(width: number, height: number): void {
    this.size = { width, height };
    this.syncDisplay();
  }

  /** The pixel ratio changes when the window moves to another display. */
  syncDisplay(): boolean {
    if (!this.size) return false;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.ceil(this.size.width * ratio);
    const h = Math.ceil(this.size.height * ratio);
    if (this.canvas.width === w && this.canvas.height === h) return false;
    this.canvas.width = w;
    this.canvas.height = h;
    this.drawn = null;
    return true;
  }

  draw(data: RenderData): void {
    this.syncDisplay();
    if (isSameFrame(this.drawn, data)) return;
    this.drawn = data;
    const { paint, canvas } = this;
    const { width, height } = canvas;
    if (!width || !height) return;
    const monochrome = data.currentTheme.id === "monochrome";
    if (monochrome !== Boolean(canvas.style.filter)) {
      canvas.style.filter = monochrome ? "grayscale(1)" : "";
    }
    const ctx = paint.ctx;
    ctx.clearRect(0, 0, width, height);
    const scale = Math.min(width / 260, height / 280);
    ctx.save();
    ctx.translate(width / 2, (height - 280 * scale) / 2);
    ctx.scale(scale, scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    drawStance(paint, data);
    // The head rides on the torso, so both share one tip from the hips.
    tipFromHips(paint, data.body);
    drawTorso(paint, data);

    const turn = Math.sin(data.yaw);
    const tilt = Math.sin(data.pitch);
    ctx.translate(turn * 10, 121 + data.breathingOffsetY * 4 + tilt * 24);
    // Keep the eyes closer to level than the shoulders.
    ctx.rotate(data.headRoll + turn * 0.09 - data.body.lean * 0.5);
    ctx.scale(
      ((1 - turn * turn * 0.12) * data.breathingScale * data.dims.headWidth) /
        140,
      ((1 - tilt * tilt * 0.38) * data.breathingScale * data.dims.headHeight) /
        170,
    );
    heads[data.appearance.kind](paint, data);
    ctx.translate(turn * 23, tilt * 24);
    drawFace(paint, data);
    ctx.restore();
  }
}
