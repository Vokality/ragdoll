import { readCatalogJson } from "./read-catalog-json.js";
import { isIP } from "node:net";
import { z } from "zod";
import { connectionUrlSchema } from "../../shared/connections.js";
import {
  endpointKey,
  type CatalogPage,
  type CatalogSearch,
  type ConnectionListing,
} from "../../shared/connection-catalog.js";

const page = z.object({
  metadata: z.object({ nextCursor: z.string().min(1).max(2048).optional() }),
  servers: z.array(z.unknown()).max(100),
});
const label = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((text) => !/[\p{Cc}\p{Bidi_Control}]/u.test(text));

const entry = z.object({
  server: z.object({
    name: label,
    title: label.nullish(),
    description: z.string().max(2048).optional(),
    remotes: z.array(z.unknown()),
    _meta: z
      .object({
        "io.modelcontextprotocol.registry/publisher-provided": z.object({
          github: z.object({ ownerAvatarUrl: z.string() }),
        }),
      })
      .optional()
      .catch(undefined),
  }),
  _meta: z
    .object({
      "io.modelcontextprotocol.registry/official": z
        .object({
          status: z.literal("active"),
          isLatest: z.literal(true),
        })
        .optional(),
    })
    .optional(),
});

const remote = z.object({
  type: z.literal("streamable-http"),
  url: connectionUrlSchema,
  headers: z
    .array(
      z.object({
        name: z.string(),
        isRequired: z.boolean().optional(),
        value: z.string().optional(),
      }),
    )
    .default([]),
});

function publicEndpoint(value: string) {
  if (/[{}\\\s]|%7[bd]/i.test(value)) return;
  const url = new URL(value);
  const host = url.hostname.replace(/\.$/, "");
  if (
    url.protocol !== "https:" ||
    !host.includes(".") ||
    isIP(host) ||
    /\.(localhost|local|internal|home|lan)$/i.test(host)
  )
    return;
  return url.href;
}

export function parseCatalogPage(input: unknown): CatalogPage {
  const { servers, metadata } = page.parse(input);
  const listings = new Map<string, ConnectionListing>();
  for (const raw of servers) {
    const item = entry.safeParse(raw);
    if (!item.success) continue;
    const { server } = item.data;
    const name = server.title ?? server.name;
    // Keep only a numeric GitHub avatar id. Never fetch publisher-controlled
    // icon URLs or pass through tracking parameters from registry metadata.
    const avatar =
      server._meta?.["io.modelcontextprotocol.registry/publisher-provided"]
        .github.ownerAvatarUrl;
    const githubAvatarId = avatar?.match(
      /^https:\/\/avatars\.githubusercontent\.com\/u\/(\d{1,16})(?:\?.*)?$/,
    )?.[1];
    if (!name || name.length > 80) continue;
    for (const candidate of server.remotes) {
      const parsed = remote.safeParse(candidate);
      if (!parsed.success) continue;
      const { headers, url, type } = parsed.data;
      const serverUrl = publicEndpoint(url);
      if (
        !serverUrl ||
        headers.some(
          (h) => h.isRequired && h.name.toLowerCase() !== "authorization",
        )
      )
        continue;
      const auth = headers.find(
        (h) => h.name.toLowerCase() === "authorization",
      );
      if (auth?.value && !/^Bearer\s/i.test(auth.value)) continue;
      const key = endpointKey(serverUrl);
      if (listings.has(key)) continue;
      listings.set(key, {
        name,
        transport: type,
        serverUrl,
        origin: {
          registry: "github",
          serverName: server.name,
          avatarId: githubAvatarId,
        },
        description: (server.description ?? "")
          .replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, " ")
          .trim()
          .slice(0, 220),
        authentication: auth ? { type: "bearer" } : { type: "oauth" },
      });
    }
  }
  return { listings: [...listings.values()], nextCursor: metadata.nextCursor };
}

// Only the registry receives the search. Never contact a listed server, render
// registry HTML, or forward local credentials while browsing.
export async function searchConnectionCatalog(
  { query, cursor }: CatalogSearch,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<CatalogPage> {
  const url = new URL("https://api.mcp.github.com/v0.1/servers");
  url.searchParams.set("limit", "24");
  if (query) url.searchParams.set("search", query);
  if (cursor) url.searchParams.set("cursor", cursor);
  const response = await request(url.href, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(10_000),
    headers: { Accept: "application/json" },
  });
  return parseCatalogPage(await readCatalogJson(response));
}
