import { serializeCanvasSvg, type CanvasDocument } from "../canvas.js";

/** Keep the title readable, without the characters file systems refuse. */
export function canvasFileName(title: string): string {
  const name = title.replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, " ").trim();
  return `${name || "Drawing"}.svg`;
}

export function downloadCanvasSvg(drawing: CanvasDocument): void {
  const url = URL.createObjectURL(
    new Blob([serializeCanvasSvg(drawing)], { type: "image/svg+xml" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = canvasFileName(drawing.title);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
