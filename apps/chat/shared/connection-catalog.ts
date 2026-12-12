import { z } from "zod";
import type { ConnectionConfig } from "./connections.js";

export const catalogSearchSchema = z.strictObject({
  query: z.string().trim().max(100),
  cursor: z.string().min(1).max(2048).optional(),
});
export type CatalogSearch = z.infer<typeof catalogSearchSchema>;

/** A suggestion only. Saving and granting access remain separate operations. */
export interface ConnectionListing extends ConnectionConfig {
  description: string;
}

export interface CatalogPage {
  listings: ConnectionListing[];
  nextCursor?: string;
}

export function endpointKey(url: string): string {
  return new URL(url).href.replace(/\/$/, "");
}

// Explicit defaults for popular services. Registry metadata can omit a sign-in
// method or list legacy SSE even when the provider offers Streamable HTTP.
export const featuredConnections = [
  {
    name: "Notion",
    description: "Find pages and update workspace notes.",
    serverUrl: "https://mcp.notion.com/mcp",
    authentication: { type: "oauth" },
  },
  {
    name: "GitHub",
    description: "Explore repositories, issues and pull requests.",
    serverUrl: "https://api.githubcopilot.com/mcp/",
    authentication: { type: "bearer" },
  },
  {
    name: "Linear",
    description: "Plan projects and manage team issues.",
    serverUrl: "https://mcp.linear.app/mcp",
    authentication: { type: "oauth" },
  },
  {
    name: "Todoist",
    description: "Organize tasks and due dates.",
    serverUrl: "https://ai.todoist.net/mcp",
    authentication: { type: "oauth" },
  },
  {
    name: "Figma",
    description: "Explore designs and component details.",
    serverUrl: "https://mcp.figma.com/mcp",
    authentication: { type: "oauth" },
  },
  {
    name: "Microsoft Learn",
    description: "Search Microsoft documentation and code samples.",
    serverUrl: "https://learn.microsoft.com/api/mcp",
    authentication: { type: "none" },
  },
  {
    name: "Sentry",
    description: "Investigate errors and performance issues.",
    serverUrl: "https://mcp.sentry.dev/mcp",
    authentication: { type: "oauth" },
  },
  {
    name: "Stripe",
    description: "Look up customers, payments and invoices.",
    serverUrl: "https://mcp.stripe.com",
    authentication: { type: "oauth" },
  },
] as const satisfies readonly ConnectionListing[];
