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
  }, "Enter an address that starts with https:// (or http:// on this computer), without a password, ? or #");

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
const name = z.string().trim().min(1).max(80);
const remoteConfigSchema = z.strictObject({
  origin: catalogOriginSchema.optional(),
  name,
  transport: z.literal("streamable-http").default("streamable-http"),
  serverUrl: connectionUrlSchema,
  authentication: connectionAuthenticationSchema,
});

// Show the exact executable and individual arguments when asking for permission.
const commandText = z
  .string()
  .regex(
    /^[^\p{Cc}\p{Bidi_Control}]*$/u,
    "Commands and arguments cannot contain control characters",
  );
export const stdioCommandSchema = z.object({
  command: commandText.trim().min(1, "Enter the program’s name or full path"),
  args: z.array(commandText).default([]),
  cwd: commandText.trim().min(1).optional(),
});
export const stdioEnvironmentSchema = z.record(
  z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  z.string().refine((value) => !value.includes("\0")),
);
const stdioConfigSchema = z.strictObject({
  name,
  transport: z.literal("stdio"),
  ...stdioCommandSchema.shape,
});
export const connectionConfigSchema = z.discriminatedUnion("transport", [
  remoteConfigSchema,
  stdioConfigSchema,
]);
const recordFields = {
  id: z.uuid(),
  enabled: z.boolean(),
  /** Tools the user lets Lumen call without asking each time. */
  allowedTools: z.array(z.string().min(1)).default([]),
};
export const connectionRecordSchema = z.discriminatedUnion("transport", [
  remoteConfigSchema.extend(recordFields),
  stdioConfigSchema.extend(recordFields),
]);
export const connectionSaveSchema = z.discriminatedUnion("transport", [
  remoteConfigSchema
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
    }),
  stdioConfigSchema.extend({
    id: z.uuid().optional(),
    env: stdioEnvironmentSchema.optional(),
  }),
]);
export type StdioCommand = z.infer<typeof stdioCommandSchema>;
export type RemoteConnectionConfig = z.infer<typeof remoteConfigSchema>;
export type ConnectionConfig = z.infer<typeof connectionConfigSchema>;
export type ConnectionRecord = z.infer<typeof connectionRecordSchema>;
export type RemoteConnectionRecord = Exclude<
  ConnectionRecord,
  { transport: "stdio" }
>;
export type ConnectionSave = z.input<typeof connectionSaveSchema>;
export type ConnectionStatus =
  "disconnected" | "connecting" | "connected" | "needs_auth" | "error";
export type ConnectionState = ConnectionRecord & {
  status: ConnectionStatus;
  toolCount: number;
  error?: string;
};
export type ConnectionInfo = ConnectionState & {
  /** Only for servers offering MCP Skills. Null when discovery failed. */
  skillCount?: number | null;
  /** The tools in `allowedTools`, named the way people read them. */
  allowedToolTitles: string[];
};
