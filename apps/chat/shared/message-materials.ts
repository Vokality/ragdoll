import { z } from "zod";
import { presetIconSchema } from "@vokality/ragdoll-extensions";

/** Things the user sends with a message: files, and items from extensions. */
export const MAX_ATTACHMENTS = 5;
export const MAX_REFERENCES = 10;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_BYTES = 64 * 1024;

export function textTooLong(name: string): string {
  return `“${name}” is too long. Text files can be up to ${MAX_TEXT_BYTES / 1024} KB.`;
}

export const IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg"] as const;
export const attachmentMediaTypeSchema = z.enum([
  ...IMAGE_MEDIA_TYPES,
  "text/plain",
]);
export type AttachmentMediaType = z.infer<typeof attachmentMediaTypeSchema>;

export const attachmentSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(200),
  mediaType: attachmentMediaTypeSchema,
});
export type Attachment = z.infer<typeof attachmentSchema>;

export function isImage({ mediaType }: Pick<Attachment, "mediaType">): boolean {
  return mediaType !== "text/plain";
}

export const attachmentUploadSchema = attachmentSchema
  .omit({ id: true })
  .extend({ data: z.instanceof(Uint8Array) });
export type AttachmentUpload = z.infer<typeof attachmentUploadSchema>;

export const referenceTargetSchema = z.strictObject({
  extensionId: z.string().min(1),
  providerId: z.string().min(1),
  itemId: z.string().min(1).max(200),
});
export type ReferenceTarget = z.infer<typeof referenceTargetSchema>;

/** How a referenced item is named in the conversation. */
export const messageReferenceSchema = z.strictObject({
  title: z.string().min(1),
  /** The kind of item, such as "Notes". */
  label: z.string().min(1),
  icon: presetIconSchema,
});
export type MessageReference = z.infer<typeof messageReferenceSchema>;

export interface ReferenceSuggestion extends ReferenceTarget, MessageReference {
  detail?: string;
}

export const referenceQuerySchema = z.string().max(100);
