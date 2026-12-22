import type { RenderData } from "../../components/render-data";
import { drawStance, drawTorso, tipFromHips } from "./body";
import { drawFace } from "./face";
import { drawHuman, drawPanda, drawRobot } from "./heads";
import { Paint } from "./paint";

const heads = { human: drawHuman, robot: drawRobot, "red-panda": drawPanda };

export class CharacterScene {
  private readonly paint: Paint;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is unavailable");
    this.paint = new Paint(ctx);
  }

  setSize(width: number, height: number) {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.ceil(width * ratio);
    const h = Math.ceil(height * ratio);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  draw(data: RenderData) {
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
