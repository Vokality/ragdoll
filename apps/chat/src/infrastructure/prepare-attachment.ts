import {
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  textTooLong,
  type AttachmentUpload,
} from "../../shared/message-materials";

/** Model providers scale larger images down, so sending more is wasted. */
const MAX_EDGE = 2048;
/** The smallest image every provider accepts. */
const MIN_EDGE = 8;
const MIN_PIXELS = 512;
const MAX_SOURCE_BYTES = 50 * 1024 * 1024;

async function encode(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  mediaType: "image/png" | "image/jpeg",
): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This device could not process the image.");
  if (mediaType === "image/jpeg") {
    context.fillStyle = "white";
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas.convertToBlob({ type: mediaType, quality: 0.9 });
}

/** Redrawing the image also drops details such as where a photo was taken. */
async function prepareImage(
  file: File,
  name: string,
): Promise<AttachmentUpload> {
  if (file.size > MAX_SOURCE_BYTES)
    throw new Error(`“${name}” is too large. Use a smaller image.`);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (cause) {
    throw new Error(
      `Lumen can’t open “${name}”. Save it as a PNG or JPEG and try again.`,
      { cause },
    );
  }
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    if (Math.min(width, height) < MIN_EDGE || width * height < MIN_PIXELS)
      throw new Error(`“${name}” is too small to read.`);
    let mediaType: "image/png" | "image/jpeg" =
      file.type === "image/jpeg" ? "image/jpeg" : "image/png";
    let image = await encode(bitmap, width, height, mediaType);
    if (mediaType === "image/png" && image.size > MAX_IMAGE_BYTES) {
      mediaType = "image/jpeg";
      image = await encode(bitmap, width, height, mediaType);
    }
    return {
      name,
      mediaType,
      data: new Uint8Array(await image.arrayBuffer()),
    };
  } finally {
    bitmap.close();
  }
}

/** Turns a chosen file into something a model can read, or explains why not. */
export async function prepareAttachment(file: File): Promise<AttachmentUpload> {
  const name = file.name.trim().slice(0, 200) || "Pasted file";
  if (file.type === "application/pdf" || /\.pdf$/iu.test(name))
    throw new Error(
      `Lumen can’t read PDFs yet. Paste the text you need from “${name}”, or attach a picture of the page.`,
    );
  // An SVG is text, and the browser cannot decode one here.
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml")
    return prepareImage(file, name);
  if (file.size > MAX_TEXT_BYTES) throw new Error(textTooLong(name));
  return {
    name,
    mediaType: "text/plain",
    data: new Uint8Array(await file.arrayBuffer()),
  };
}
