import { expect, it } from "bun:test";
import { connectionConfigSchema } from "../../shared/connections.js";
import {
  featuredConnections,
  endpointKey,
} from "../../shared/connection-catalog.js";
import {
  parseCatalogPage,
  searchConnectionCatalog,
} from "./connection-catalog.js";

const url = "https://tools.example.org/mcp";
const remote = { url, type: "streamable-http" };
const server = {
  name: "org.example/docs",
  title: "Docs",
  description: "Search documentation",
  remotes: [remote],
};

it("offers unique and valid featured connection defaults", () => {
  const urls = new Set<string>();
  for (const { name, serverUrl, authentication } of featuredConnections) {
    connectionConfigSchema.parse({ name, serverUrl, authentication });
    expect(serverUrl.startsWith("https://")).toBe(true);
    urls.add(endpointKey(serverUrl));
  }
  expect(urls.size).toBe(featuredConnections.length);
});

it("ignores unsupported or invalid registry entries without losing compatible services", () => {
  const invalid = [
    { type: "sse", url },
    { ...remote, headers: [{ name: "X-Api-Key", isRequired: true }] },
    { ...remote, headers: [{ name: "Authorization", value: "Basic {token}" }] },
    ...[
      "bad",
      "http://tools.example.org/mcp",
      "https://localhost/mcp",
      "https://192.168.1.1/mcp",
      "https://user:secret@tools.example.org",
      "https://tools.example.org/{region}",
      "https://tools.example.org/?token=secret",
      "https://tools.example.org/#fragment",
    ].map((url) => ({ ...remote, url })),
  ];
  const actual = parseCatalogPage({
    metadata: { nextCursor: "more" },
    servers: [
      null,
      { server: { name: "local", packages: [] } },
      { server: { ...server, remotes: invalid } },
      {
        server: { ...server, title: "Withdrawn" },
        _meta: {
          "io.modelcontextprotocol.registry/official": {
            status: "deleted",
            isLatest: true,
          },
        },
      },
      {
        server: { ...server, remotes: [remote, { ...remote, url: url + "/" }] },
      },
      {
        server: {
          name: "org.example/issues",
          remotes: [
            {
              ...remote,
              url: url + "/issues",
              headers: [{ name: "Authorization", value: "Bearer {token}" }],
            },
          ],
        },
      },
    ],
  });
  expect(actual).toEqual({
    nextCursor: "more",
    listings: [
      {
        name: "Docs",
        description: "Search documentation",
        transport: "streamable-http",
        serverUrl: url,
        authentication: { type: "oauth" },
        origin: { registry: "github", serverName: server.name },
      },
      {
        name: "org.example/issues",
        description: "",
        transport: "streamable-http",
        serverUrl: url + "/issues",
        authentication: { type: "bearer" },
        origin: { registry: "github", serverName: "org.example/issues" },
      },
    ],
  });
});

it("queries only the fixed registry and treats query and cursor as data", async () => {
  const query = "tickets & search=ab",
    cursor = "page/2+abc=";
  const page = await searchConnectionCatalog(
    { query, cursor },
    async (input, options) => {
      const request = new URL(input);
      expect(request.origin + request.pathname).toBe(
        "https://api.mcp.github.com/v0.1/servers",
      );
      expect(request.searchParams.getAll("search")).toEqual([query]);
      expect(request.searchParams.get("cursor")).toBe(cursor);
      expect(options.credentials).toBe("omit");
      expect(options.redirect).toBe("error");
      return Response.json({ metadata: {}, servers: [{ server }] });
    },
  );
  expect(page.listings[0]?.name).toBe("Docs");
});

it("distinguishes a failed catalog request from an empty page", async () => {
  for (const response of [
    new Response("", { status: 503 }),
    Response.json({ servers: "invalid" }),
    new Response(" ".repeat(4194305)),
  ]) {
    await expect(
      searchConnectionCatalog({ query: "" }, async () => response),
    ).rejects.toThrow();
  }
  expect(parseCatalogPage({ metadata: {}, servers: [] }).listings).toEqual([]);
});

it("uses only numeric GitHub publisher avatars, never a listing’s arbitrary image URL", () => {
  function listing(ownerAvatarUrl: string) {
    return parseCatalogPage({
      metadata: {},
      servers: [
        {
          server: {
            ...server,
            _meta: {
              "io.modelcontextprotocol.registry/publisher-provided": {
                github: { ownerAvatarUrl },
              },
            },
            icons: [{ src: "https://untrusted.example/icon" }],
          },
        },
      ],
    }).listings[0];
  }
  expect(
    listing("https://avatars.githubusercontent.com/u/9919?v=4")?.origin
      ?.avatarId,
  ).toBe("9919");
  expect(
    listing("https://untrusted.example/u/9919")?.origin?.avatarId,
  ).toBeUndefined();
  expect(
    listing("https://avatars.githubusercontent.com/u/9919/path")?.origin
      ?.avatarId,
  ).toBeUndefined();
});
