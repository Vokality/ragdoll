// Wire contract. Lumen vendors this file in apps/chat/shared/marketplace.ts.
import { z } from "zod";

const text = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .regex(/^[^\p{Cc}\p{Bidi_Control}]+$/u);
const version = z
  .string()
  .max(32)
  .regex(/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/);
const host = z.enum([
  "lifecycle",
  "appWindow",
  "power",
  "connectivity",
  "dailyActivity",
  "storage",
  "notifications",
  "conversationEvents",
  "timers",
  "scheduler",
  "ipc",
  "logger",
  "oauth",
  "config",
]);
export const categories = [
  "Productivity",
  "Creativity",
  "Learning",
  "Wellbeing",
  "Games",
  "Utilities",
] as const;
export const listingSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/),
  name: text(64),
  description: text(240),
  category: z.enum(categories),
  repository: z
    .string()
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,99}$/,
    ),
  version,
  asset: z
    .string()
    .max(160)
    .regex(/^[a-zA-Z0-9._-]*ragdoll[a-zA-Z0-9._-]*\.tar\.gz$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  minLumenVersion: version,
  releaseNotes: text(500),
  capabilities: z
    .array(
      z.enum([
        "tools",
        "slots",
        "services",
        "stateChannels",
        "views",
        "references",
      ]),
    )
    .min(1)
    .max(6),
  requiredCapabilities: z.array(host).max(14),
  optionalCapabilities: z.array(host).max(14),
});
export const catalogEntrySchema = listingSchema.extend({
  icon: z.boolean(),
  preview: z.boolean(),
  featured: z.boolean(),
});
export const catalogSchema = z
  .strictObject({
    // 1 is the feed for Lumen 0.1.17 and earlier; 2 is the current one.
    schemaVersion: z.literal([1, 2]),
    revision: z.string().regex(/^[a-f0-9]{40}$/),
    extensions: z.array(catalogEntrySchema).max(2000),
  })
  .refine(
    ({ extensions }) =>
      new Set(extensions.map((e) => e.id)).size === extensions.length,
    "Duplicate extension ID",
  );
export type Listing = z.infer<typeof listingSchema>;
export type Catalog = z.infer<typeof catalogSchema>;
export type CatalogEntry = z.infer<typeof catalogEntrySchema>;
export function downloadUrl(
  entry: Pick<Listing, "repository" | "version" | "asset">,
) {
  return (
    "https://github.com/" +
    entry.repository +
    "/releases/download/v" +
    entry.version +
    "/" +
    entry.asset
  );
}
