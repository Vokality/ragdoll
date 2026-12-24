import type { RenderData } from "../../components/render-data";
import { drawStance, drawTorso, tipFromHips } from "./body";
import { drawFace } from "./face";
import { drawHuman, drawPanda, drawRobot } from "./heads";
import { Paint } from "./paint";

/** Frames are plain data, replaced rather than changed in place. */
function isSameFrame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const before = Object.entries(a);
  const after = new Map(Object.entries(b));
  return (
    before.length === after.size &&
    before.every(([key, value]) => isSameFrame(value, after.get(key)))
  );
}

const heads = { human: drawHuman, robot: drawRobot, "red-panda": drawPanda };

export class CharacterScene {
  private readonly paint: Paint;
  /** Layout size, once known. Until then the canvas keeps its own. */
  private size: { width: number; height: number } | null = null;
  /** What the canvas shows now. */
  private drawn: RenderData | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is unavailable");
    this.paint = new Paint(ctx);
  }

  setSize(width: number, height: number) {
    this.size = { width, height };
    this.fitDisplay();
  }

  /** The pixel ratio changes when the window moves to another display. */
  private fitDisplay() {
    if (!this.size) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.ceil(this.size.width * ratio);
    const h = Math.ceil(this.size.height * ratio);
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.drawn = null;
  }

  draw(data: RenderData) {
    this.fitDisplay();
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
