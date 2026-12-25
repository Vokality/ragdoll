import type { RagdollTheme } from "../../themes/types";

// Static contours are shared across frames and between portraits. Animated
// curves use the context directly so the cache only holds authored shapes.
const contours = new Map<string, Path2D>();
export const ink = "#29223b";
export const outline = "#f4f6ff";
export const cream = "#fff4db";
export const gold = "#ffca49";
export const teal = "#44d9bd";

/** The red panda's fur. Themes other than the default recolour all of it. */
export function pandaFur({ id, colors }: RagdollTheme): {
  face: string;
  tail: string;
} {
  return id === "default"
    ? { face: "#fa7538", tail: "#f9863f" }
    : { face: colors.skin.mid, tail: colors.skin.mid };
}

export type PaintFill = string | CanvasGradient;

export class Paint {
  readonly ctx: CanvasRenderingContext2D;

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
  }

  gradient(
    top: number,
    bottom: number,
    light: string,
    dark: string,
  ): CanvasGradient {
    const fill = this.ctx.createLinearGradient(0, top, 0, bottom);
    fill.addColorStop(0, light);
    fill.addColorStop(1, dark);
    return fill;
  }

  path(
    d: string,
    fill: PaintFill | null,
    stroke: string = ink,
    width: number = 3,
  ): void {
    let path = contours.get(d);
    if (!path) {
      path = new Path2D(d);
      contours.set(d, path);
    }
    this.paint(path, fill, stroke, width);
  }

  oval(
    x: number,
    y: number,
    rx: number,
    ry: number,
    fill: PaintFill | null,
    stroke: string = ink,
    width: number = 0,
  ): void {
    this.ctx.beginPath();
    this.ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    this.finishCurrentPath(fill, stroke, width);
  }

  box(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fill: PaintFill,
    stroke: string = ink,
    width: number = 3,
  ): void {
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, radius);
    this.finishCurrentPath(fill, stroke, width);
  }

  private finishCurrentPath(
    fill: PaintFill | null,
    stroke: string,
    width: number,
  ): void {
    if (fill) {
      this.ctx.fillStyle = fill;
      this.ctx.fill();
    }
    if (width) {
      this.ctx.lineWidth = width;
      this.ctx.strokeStyle = stroke;
      this.ctx.stroke();
    }
  }

  private paint(
    path: Path2D,
    fill: PaintFill | null,
    stroke: string,
    width: number,
  ): void {
    if (fill) {
      this.ctx.fillStyle = fill;
      this.ctx.fill(path);
    }
    if (width) {
      this.ctx.lineWidth = width;
      this.ctx.strokeStyle = stroke;
      this.ctx.stroke(path);
    }
  }

  /** Draw a part on the right of the canvas, then its reflection on the left. */
  mirror(draw: (side: "right" | "left") => void): void {
    this.ctx.save();
    draw("right");
    this.ctx.scale(-1, 1);
    draw("left");
    this.ctx.restore();
  }
}
