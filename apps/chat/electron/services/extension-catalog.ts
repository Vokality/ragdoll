import { verify } from "node:crypto";
import { gte } from "semver";
import { z } from "zod";
import { catalogSchema } from "../../shared/marketplace.js";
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

export class ExtensionCatalog {
  constructor(
    private readonly version: string,
    private readonly request: (
      url: string,
      init: RequestInit,
    ) => Promise<Response>,
  ) {}

  async list(): Promise<MarketplaceExtension[]> {
    const response = await this.request(
      root + "refs/heads/catalog/catalog.json",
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
    const { revision, extensions } = catalogSchema.parse(JSON.parse(payload));
    return extensions.map((entry) => {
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
