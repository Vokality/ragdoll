import { validPath } from "./svg-path.js";
import { z } from "zod";

/** A bounded vector document. Coordinates use the document's viewBox units. */
const coordinate = z.number().finite().min(-10000).max(10000);
const size = z.number().finite().positive().max(10000);
const paint = z.string().regex(/^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|none)$/);
const base = {
  id: z.string().min(1).max(80),
  fill: paint,
  stroke: paint,
  strokeWidth: z.number().finite().min(0).max(100),
  opacity: z.number().finite().min(0).max(1),
};
const storedElementSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    type: z.literal("rect"),
    x: coordinate,
    y: coordinate,
    width: size,
    height: size,
    radius: z.number().min(0).max(500),
  }),
  z.strictObject({
    ...base,
    type: z.literal("ellipse"),
    cx: coordinate,
    cy: coordinate,
    rx: size,
    ry: size,
  }),
  z.strictObject({
    ...base,
    type: z.literal("path"),
    d: z
      .string()
      .min(1)
      .max(12000)
      .regex(/^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/),
  }),
  z.strictObject({
    ...base,
    type: z.literal("text"),
    x: coordinate,
    y: coordinate,
    text: z.string().min(1).max(2000),
    fontSize: z.number().positive().max(300),
    anchor: z.enum(["start", "middle", "end"]),
  }),
]);
interface CanvasElementBase {
  id: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
}

export type CanvasElement =
  | (CanvasElementBase & {
      type: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      radius: number;
    })
  | (CanvasElementBase & {
      type: "ellipse";
      cx: number;
      cy: number;
      rx: number;
      ry: number;
    })
  | (CanvasElementBase & {
      type: "path";
      d: string;
    })
  | (CanvasElementBase & {
      type: "text";
      x: number;
      y: number;
      text: string;
      fontSize: number;
      anchor: "start" | "middle" | "end";
    });

export interface CanvasDocument {
  title: string;
  width: number;
  height: number;
  background: string;
  elements: CanvasElement[];
}

const validatedElementSchema = storedElementSchema.superRefine(
  (element, ctx) => {
    if (element.type === "path" && !validPath(element.d)) {
      ctx.addIssue({
        code: "custom",
        path: ["d"],
        message: `Invalid SVG path in element '${element.id}'. Supply complete commands beginning with M.`,
      });
    }
  },
);
export const canvasElementSchema: z.ZodType<CanvasElement> =
  validatedElementSchema;
const canvasDocumentBaseSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(120),
    width: size,
    height: size,
    background: paint,
    elements: z.array(storedElementSchema).max(500),
  })
  .refine(
    (document) =>
      new Set(document.elements.map((element) => element.id)).size ===
      document.elements.length,
    "Canvas element IDs must be unique",
  );
/** The document's structure. Path syntax is checked by `canvasDocumentSchema`. */
export const canvasDocumentShapeSchema: z.ZodType<CanvasDocument> =
  canvasDocumentBaseSchema;
export const canvasDocumentSchema: z.ZodType<CanvasDocument> =
  canvasDocumentBaseSchema.safeExtend({
    elements: z.array(validatedElementSchema).max(500),
  });
/** Only old path syntax is recoverable. Reject other invalid data unchanged. */
export function recoverCanvasDocument(value: unknown): {
  document: CanvasDocument;
  skipped: number;
} {
  const document = canvasDocumentShapeSchema.parse(value);
  const elements = document.elements.filter(
    (element) => element.type !== "path" || validPath(element.d),
  );
  return {
    document: { ...document, elements },
    skipped: document.elements.length - elements.length,
  };
}

function escapeXml(value: string | number): string {
  return String(value).replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&apos;";
    }
  });
}

/** Export inert SVG: no markup, scripts, remote resources, or arbitrary attributes. */
export function serializeCanvasSvg(document: CanvasDocument): string {
  const validated = canvasDocumentSchema.parse(document);
  const elements = validated.elements
    .map((element) => {
      const attributes = `fill="${element.fill}" stroke="${element.stroke}" stroke-width="${element.strokeWidth}" opacity="${element.opacity}"`;
      switch (element.type) {
        case "rect":
          return `<rect ${attributes} x="${element.x}" y="${element.y}" width="${element.width}" height="${element.height}" rx="${element.radius}"/>`;
        case "ellipse":
          return `<ellipse ${attributes} cx="${element.cx}" cy="${element.cy}" rx="${element.rx}" ry="${element.ry}"/>`;
        case "path":
          return `<path ${attributes} d="${escapeXml(element.d)}" stroke-linecap="round" stroke-linejoin="round"/>`;
        case "text":
          return `<text ${attributes} x="${element.x}" y="${element.y}" font-size="${element.fontSize}" font-family="sans-serif" text-anchor="${element.anchor}">${escapeXml(element.text)}</text>`;
      }
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${validated.width}" height="${validated.height}" viewBox="0 0 ${validated.width} ${validated.height}"><title>${escapeXml(validated.title)}</title><rect width="100%" height="100%" fill="${validated.background}"/>${elements}</svg>`;
}
