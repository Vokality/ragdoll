import { verify } from "node:crypto";
import { gte } from "semver";
import { z } from "zod";
import { catalogEntrySchema, catalogSchema } from "../../shared/marketplace.js";
import type { MarketplaceExtension } from "../../shared/extensions.js";
import { readCatalogJson } from "./read-catalog-json.js";

const root = "https://raw.githubusercontent.com/Vokality/lumen-market-place/";
const catalogKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAJ2Wip4O1GGRSCHEvpt5+xUbHXjwKk53XBj1LEl23IH0=
-----END PUBLIC KEY-----`;
const signed = z.strictObject({
  payload: z.string(),
  signature: z.base64().length(88),
});

const feed = z.strictObject({
  ...catalogSchema.shape,
  extensions: z.array(z.unknown()).max(2000),
});

/** Reads listings one at a time. A listing written for a later Lumen, such as
 * one with a new capability, is left out and the others still load. */
export function readCatalog(payload: string) {
  const { revision, extensions } = feed.parse(JSON.parse(payload));
  return {
    revision,
    entries: extensions.flatMap((extension) => {
      const entry = catalogEntrySchema.safeParse(extension);
      return entry.success ? [entry.data] : [];
    }),
  };
}

export class ExtensionCatalog {
  private readonly version: string;
  private readonly request: (
    url: string,
    init: RequestInit,
  ) => Promise<Response>;

  constructor(
    version: string,
    request: (url: string, init: RequestInit) => Promise<Response>,
  ) {
    this.version = version;
    this.request = request;
  }

  async list(): Promise<MarketplaceExtension[]> {
    const response = await this.request(
      root + "refs/heads/catalog/catalog-v2.json",
      {
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      },
    );
    const { payload, signature } = signed.parse(
      await readCatalogJson(response),
    );
    if (
      !verify(
        null,
        Buffer.from(payload),
        catalogKey,
        Buffer.from(signature, "base64"),
      )
    )
      throw new Error("Invalid marketplace signature");
    const { revision, entries } = readCatalog(payload);
    return entries.map((entry) => {
      const base = root + revision + "/extensions/" + entry.id + "/";
      return {
        ...entry,
        compatible: gte(this.version, entry.minLumenVersion),
        iconUrl: entry.icon ? base + "icon.png" : undefined,
        previewUrl: entry.preview ? base + "preview.png" : undefined,
      };
    });
  }
}
