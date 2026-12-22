import { describe, expect, test } from "bun:test";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import {
  buildContentSecurityPolicy,
  getAppUri,
  isVisibleTo,
  readAppDocument,
} from "./mcp-app.js";

function tool(meta?: Tool["_meta"]): Tool {
  return { name: "show", inputSchema: { type: "object" }, _meta: meta };
}

describe("tools with apps", () => {
  test("reads the current and the older key, and ignores other addresses", () => {
    expect(getAppUri(tool({ ui: { resourceUri: "ui://demo/a" } }))).toBe(
      "ui://demo/a",
    );
    expect(getAppUri(tool({ "ui/resourceUri": "ui://demo/b" }))).toBe(
      "ui://demo/b",
    );
    expect(
      getAppUri(tool({ ui: { resourceUri: "https://demo.example" } })),
    ).toBeUndefined();
    expect(getAppUri(tool())).toBeUndefined();
  });

  test("keeps app-only and model-only tools apart", () => {
    expect(isVisibleTo(tool(), "model")).toBe(true);
    expect(isVisibleTo(tool(), "app")).toBe(true);
    const appOnly = tool({ ui: { visibility: ["app"] } });
    expect(isVisibleTo(appOnly, "model")).toBe(false);
    expect(isVisibleTo(appOnly, "app")).toBe(true);
    expect(isVisibleTo(tool({ ui: { visibility: ["model"] } }), "app")).toBe(
      false,
    );
  });
});

describe("app pages", () => {
  test("block every address by default", () => {
    const policy = buildContentSecurityPolicy(undefined);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("frame-src 'none'");
    expect(policy).not.toContain("https:");
  });

  test("allow declared origins but nothing that could add a rule", () => {
    const policy = buildContentSecurityPolicy({
      connectDomains: ["https://api.example.com", "https:", "*", "'self'"],
      resourceDomains: [
        "https://*.cdn.example.com:8443",
        "https://a.example; script-src *",
      ],
      frameDomains: ["http://insecure.example"],
      baseUriDomains: [],
    });
    expect(policy).toContain("connect-src https://api.example.com;");
    expect(policy).toContain(
      "script-src 'self' 'unsafe-inline' https://*.cdn.example.com:8443;",
    );
    expect(policy).toContain("frame-src 'none'");
    expect(policy.split("; ")).toHaveLength(11);
  });

  test("are read from text or base64 and must be apps", () => {
    const mimeType = "text/html;profile=mcp-app";
    const uri = "ui://demo/a";
    expect(
      readAppDocument(uri, {
        contents: [
          {
            uri,
            mimeType,
            text: "<p>Hi</p>",
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      }),
    ).toMatchObject({ html: "<p>Hi</p>", prefersBorder: false });
    expect(
      readAppDocument(uri, {
        contents: [{ uri, mimeType, blob: btoa("<p>Hi</p>") }],
      }),
    ).toMatchObject({ html: "<p>Hi</p>", prefersBorder: true });
    expect(() =>
      readAppDocument(uri, {
        contents: [{ uri, mimeType: "text/html", text: "<p>Hi</p>" }],
      }),
    ).toThrow("did not return an app");
    expect(() => readAppDocument(uri, { contents: [] })).toThrow();
  });
});
