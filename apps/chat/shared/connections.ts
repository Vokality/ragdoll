import { z } from "zod";

/** Public connection configuration; credentials never travel back to the renderer. */
export function isLoopbackHost(hostname: string) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

export const connectionUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      !url.hash &&
      !url.search &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && isLoopbackHost(url.hostname)))
    );
  }, "Use HTTPS (or local HTTP), without credentials, query parameters, or a fragment");

export const connectionAuthenticationSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("none") }),
  z.strictObject({ type: z.literal("bearer") }),
  z.strictObject({
    type: z.literal("oauth"),
    clientId: z.string().trim().min(1).optional(),
    clientMetadataUrl: z.url({ protocol: /^https$/ }).optional(),
    callbackPort: z.number().int().min(1024).max(65535).optional(),
  }),
]);
// Public catalog attribution only. Never persist arbitrary image URLs.
export const catalogOriginSchema = z.strictObject({
  registry: z.literal("github"),
  serverName: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .regex(/^[^\p{Cc}\p{Bidi_Control}]+$/u),
  avatarId: z
    .string()
    .regex(/^\d{1,16}$/)
    .optional(),
});
export const connectionConfigSchema = z.strictObject({
  origin: catalogOriginSchema.optional(),
  name: z.string().trim().min(1).max(80),
  serverUrl: connectionUrlSchema,
  authentication: connectionAuthenticationSchema,
});
export const connectionRecordSchema = connectionConfigSchema.extend({
  id: z.uuid(),
  enabled: z.boolean(),
  /** Tools the user lets Lumen call without asking each time. */
  allowedTools: z.array(z.string().min(1)).default([]),
});
export const connectionSaveSchema = connectionConfigSchema
  .extend({
    id: z.uuid().optional(),
    bearerToken: z.string().trim().min(1).max(16384).optional(),
  })
  .superRefine((value, context) => {
    if (value.bearerToken && value.authentication.type !== "bearer")
      context.addIssue({
        code: "custom",
        message: "Tokens require bearer authentication",
      });
  });
export type ConnectionConfig = z.infer<typeof connectionConfigSchema>;
export type ConnectionRecord = z.infer<typeof connectionRecordSchema>;
export type ConnectionSave = z.infer<typeof connectionSaveSchema>;
export type ConnectionStatus =
  "disconnected" | "connecting" | "connected" | "needs_auth" | "error";
export interface ConnectionInfo extends ConnectionRecord {
  status: ConnectionStatus;
  toolCount: number;
  /** The tools in `allowedTools`, named the way people read them. */
  allowedToolTitles: string[];
  error?: string;
}
