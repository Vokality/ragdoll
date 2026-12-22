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
export function pandaFur({ id, colors }: RagdollTheme) {
  return id === "default"
    ? { face: "#fa7538", tail: "#f9863f" }
    : { face: colors.skin.mid, tail: colors.skin.mid };
}

type Fill = string | CanvasGradient;

export class Paint {
  constructor(readonly ctx: CanvasRenderingContext2D) {}

  gradient(top: number, bottom: number, light: string, dark: string) {
    const fill = this.ctx.createLinearGradient(0, top, 0, bottom);
    fill.addColorStop(0, light);
    fill.addColorStop(1, dark);
    return fill;
  }

  path(d: string, fill: Fill | null, stroke = ink, width = 3) {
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
    fill: Fill | null,
    stroke = ink,
    width = 0,
  ) {
    const path = new Path2D();
    path.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    this.paint(path, fill, stroke, width);
  }

  box(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fill: Fill,
    stroke = ink,
    width = 3,
  ) {
    const path = new Path2D();
    path.roundRect(x, y, w, h, radius);
    this.paint(path, fill, stroke, width);
  }

  private paint(
    path: Path2D,
    fill: Fill | null,
    stroke: string,
    width: number,
  ) {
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
  mirror(draw: (side: "right" | "left") => void) {
    this.ctx.save();
    draw("right");
    this.ctx.scale(-1, 1);
    draw("left");
    this.ctx.restore();
  }
}
