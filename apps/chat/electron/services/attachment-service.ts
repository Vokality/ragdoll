import {
  isImage,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  textTooLong,
  type Attachment,
  type AttachmentMediaType,
  type AttachmentUpload,
} from "../../shared/message-materials.js";
import type { AttachmentRepository } from "../infrastructure/attachment-repository.js";

/**
 * Files added but not sent. A draft holds far fewer, so the oldest ones belong
 * to drafts that closed with their window.
 */
const MAX_UNSENT = 20;

const SIGNATURES: Record<
  Exclude<AttachmentMediaType, "text/plain">,
  readonly number[]
> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff],
};

function detectImage(data: Uint8Array): AttachmentMediaType | undefined {
  if (SIGNATURES["image/png"].every((byte, index) => data[index] === byte))
    return "image/png";
  if (SIGNATURES["image/jpeg"].every((byte, index) => data[index] === byte))
    return "image/jpeg";
  return undefined;
}

/** Undefined when the bytes are not readable text. */
function decodeText(data: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}

function toDataUrl(mediaType: AttachmentMediaType, data: Uint8Array): string {
  return `data:${mediaType};base64,${Buffer.from(data).toString("base64")}`;
}

function check({ name, mediaType, data }: AttachmentUpload): void {
  if (mediaType === "text/plain") {
    if (data.length > MAX_TEXT_BYTES) throw new Error(textTooLong(name));
    if (!decodeText(data)?.trim())
      throw new Error(`“${name}” has no text Lumen can read.`);
    return;
  }
  if (data.length > MAX_IMAGE_BYTES)
    throw new Error(
      `“${name}” is too large. Images can be up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`,
    );
  if (detectImage(data) !== mediaType)
    throw new Error(`“${name}” isn’t a PNG or JPEG image.`);
}

/** Files the user adds to messages, from the draft until the chat is cleared. */
export class AttachmentService {
  private readonly unsent = new Map<string, Attachment>();

  private readonly files: AttachmentRepository;

  constructor(files: AttachmentRepository) {
    this.files = files;
  }

  /** Rejects with a message for the user when the file cannot be used. */
  async add(upload: AttachmentUpload): Promise<Attachment> {
    check(upload);
    const [oldest] = this.unsent.keys();
    if (oldest && this.unsent.size >= MAX_UNSENT) await this.discard(oldest);
    const { data, ...details } = upload;
    const attachment = { id: globalThis.crypto.randomUUID(), ...details };
    this.unsent.set(attachment.id, attachment);
    try {
      await this.files.save(attachment.id, data);
    } catch (error) {
      this.unsent.delete(attachment.id);
      throw error;
    }
    return attachment;
  }

  /** Remove a file from a draft. A file in a sent message stays. */
  async discard(id: string): Promise<void> {
    if (this.unsent.delete(id)) await this.files.remove(id);
  }

  getUnsent(ids: readonly string[]): Attachment[] {
    return ids.map((id) => {
      const attachment = this.unsent.get(id);
      if (!attachment)
        throw new Error(
          "An attached file is no longer available. Remove it and attach it again.",
        );
      return attachment;
    });
  }

  markSent(ids: readonly string[]): void {
    for (const id of ids) this.unsent.delete(id);
  }

  /** The text of a text file, or an image as a data URL. Null when it is gone. */
  async read(attachment: Attachment): Promise<string | null> {
    const data = await this.files.read(attachment.id);
    if (!data) return null;
    return isImage(attachment)
      ? toDataUrl(attachment.mediaType, data)
      : (decodeText(data) ?? null);
  }

  /** A data URL for showing an image, or null when there is nothing to show. */
  async preview(id: string): Promise<string | null> {
    const data = await this.files.read(id);
    const mediaType = data ? detectImage(data) : undefined;
    return data && mediaType ? toDataUrl(mediaType, data) : null;
  }

  /** Delete files that no message or draft uses. */
  retain(sentIds: readonly string[]): Promise<void> {
    return this.files.retain(new Set([...sentIds, ...this.unsent.keys()]));
  }
}
