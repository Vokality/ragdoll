import type {
  ClientCapabilities,
  ReadResourceResult,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

/** The host side of MCP Apps (SEP-1865, version 2026-01-26). */
const APP_MEDIA_TYPE = "text/html;profile=mcp-app";
const MAX_DOCUMENT_LENGTH = 5 * 1024 * 1024;

export const APP_CLIENT_CAPABILITIES: ClientCapabilities = {
  extensions: {
    "io.modelcontextprotocol/ui": { mimeTypes: [APP_MEDIA_TYPE] },
  },
};

/** Who is calling a connection's tool. */
export type ToolCaller = "model" | "app";

const appUriSchema = z.string().startsWith("ui://");
const toolMetaSchema = z.object({
  ui: z
    .object({
      resourceUri: appUriSchema.optional(),
      visibility: z.array(z.string()).optional(),
    })
    .optional(),
  // Servers written before the final specification use this key.
  "ui/resourceUri": appUriSchema.optional(),
});

function readToolMeta(tool: Tool) {
  return toolMetaSchema.safeParse(tool._meta).data;
}

export function isVisibleTo(tool: Tool, caller: ToolCaller): boolean {
  return readToolMeta(tool)?.ui?.visibility?.includes(caller) ?? true;
}

/** The app that shows this tool's results, if it has one. */
export function getAppUri(tool: Tool): string | undefined {
  const meta = readToolMeta(tool);
  return meta?.ui?.resourceUri ?? meta?.["ui/resourceUri"];
}

export interface AppDocument {
  html: string;
  contentSecurityPolicy: string;
  prefersBorder: boolean;
}

const domainsSchema = z.array(z.string()).default([]);
const resourceMetaSchema = z.object({
  ui: z
    .object({
      csp: z
        .object({
          connectDomains: domainsSchema,
          resourceDomains: domainsSchema,
          frameDomains: domainsSchema,
          baseUriDomains: domainsSchema,
        })
        .optional(),
      prefersBorder: z.boolean().optional(),
    })
    .optional(),
});

/** A plain origin. Anything else could add its own rules to the policy. */
const ORIGIN = /^(?:https|wss):\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/iu;

function sources(fixed: readonly string[], domains: readonly string[] = []) {
  const allowed = [...fixed, ...domains.filter((value) => ORIGIN.test(value))];
  return allowed.length ? allowed.join(" ") : "'none'";
}

type AppDomains = NonNullable<
  z.infer<typeof resourceMetaSchema>["ui"]
>["csp"];

/** Blocks every address the app did not declare. */
export function buildContentSecurityPolicy(domains: AppDomains): string {
  const resources = domains?.resourceDomains;
  return [
    "default-src 'none'",
    `script-src ${sources(["'self'", "'unsafe-inline'"], resources)}`,
    `style-src ${sources(["'self'", "'unsafe-inline'"], resources)}`,
    `img-src ${sources(["'self'", "data:"], resources)}`,
    `font-src ${sources(["'self'"], resources)}`,
    `media-src ${sources(["'self'", "data:"], resources)}`,
    `connect-src ${sources([], domains?.connectDomains)}`,
    `frame-src ${sources([], domains?.frameDomains)}`,
    `base-uri ${sources(["'self'"], domains?.baseUriDomains)}`,
    "object-src 'none'",
    "form-action 'none'",
  ].join("; ");
}

export function readAppDocument(
  uri: string,
  { contents }: ReadResourceResult,
): AppDocument {
  const content = contents.find((candidate) => candidate.uri === uri);
  if (content?.mimeType?.replaceAll(" ", "") !== APP_MEDIA_TYPE)
    throw new Error("The server did not return an app");
  const html =
    "text" in content
      ? content.text
      : new TextDecoder().decode(Buffer.from(content.blob, "base64"));
  if (html.length > MAX_DOCUMENT_LENGTH)
    throw new Error("The server returned an app that is too large");
  const ui = resourceMetaSchema.safeParse(content._meta).data?.ui;
  return {
    html,
    contentSecurityPolicy: buildContentSecurityPolicy(ui?.csp),
    prefersBorder: ui?.prefersBorder ?? true,
  };
}
