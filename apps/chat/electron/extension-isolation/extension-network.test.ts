import { expect, it } from "bun:test";
import { connect, createServer } from "node:net";
import {
  isLocalAddress,
  isPageHeader,
  isPublicUrl,
  resolvePublicEndpoint,
  restrictNetwork,
  startExtensionEgressProxy,
} from "./extension-network.js";

it("recognizes this computer and the networks behind it", () => {
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "172.31.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "64:ff9b::127.0.0.1",
    "64:ff9b::c0a8:101",
    "2002:7f00:1::",
    "fec0::1",
    "ff02::fb",
    "224.0.0.251",
    "255.255.255.255",
  ])
    expect([address, isLocalAddress(address)]).toEqual([address, true]);
  for (const address of [
    "1.1.1.1",
    "172.32.0.1",
    "2606:4700::1111",
    // Networks without IPv4 reach 1.1.1.1 like this.
    "64:ff9b::101:101",
    // Some proxies use these ranges for every website.
    "198.18.0.7",
    "fc00::7",
  ])
    expect([address, isLocalAddress(address)]).toEqual([address, false]);
});

it("lets an extension reach the public internet only", async () => {
  const names: Record<string, string[]> = {
    "api.example.com": ["93.184.216.34"],
    localhost: ["127.0.0.1", "::1"],
    "router.example.com": ["93.184.216.34", "192.168.1.1"],
  };
  const route = (proxied: boolean) => ({
    addresses: async (hostname: string) => {
      const addresses = names[hostname];
      if (!addresses) throw new Error("Not found");
      return addresses;
    },
    usesProxy: async () => proxied,
  });
  for (const [url, allowed] of [
    ["https://api.example.com/forecast", true],
    ["wss://api.example.com/live", true],
    ["https://1.1.1.1/", true],
    ["http://api.example.com/", false],
    ["https://localhost:8443/", false],
    ["https://127.0.0.1/", false],
    ["https://2130706433/", false],
    ["https://[::1]/", false],
    ["https://router.example.com/", false],
    ["file:///etc/hosts", false],
  ] as const)
    expect([url, await isPublicUrl(url, route(false))]).toEqual([url, allowed]);

  // Unresolved and empty DNS results fail closed by default, even behind a proxy.
  const unknown = "https://unknown.example.com/";
  expect(await isPublicUrl(unknown, route(true))).toBe(false);
  expect(await isPublicUrl(unknown, route(false))).toBe(false);
  expect(
    await isPublicUrl(unknown, route(true), { allowUnresolvedViaProxy: true }),
  ).toBe(true);
  expect(await isPublicUrl("https://localhost/", route(true))).toBe(false);

  // Empty DNS results fail closed by default.
  const emptyRoute = (proxied: boolean) => ({
    addresses: async () => [],
    usesProxy: async () => proxied,
  });
  expect(
    await isPublicUrl("https://empty.example.com/", emptyRoute(false)),
  ).toBe(false);
  expect(
    await isPublicUrl("https://empty.example.com/", emptyRoute(true)),
  ).toBe(false);
});

it("resolves DNS once and blocks local or rebinding endpoints in the egress proxy", async () => {
  expect(
    await resolvePublicEndpoint("rebind.example", async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]),
  ).toBeNull();
  expect(
    await resolvePublicEndpoint("public.example", async () => [
      { address: "93.184.216.34", family: 4 },
    ]),
  ).toEqual({ address: "93.184.216.34", family: 4 });

  const localTarget = createServer((socket) => socket.end("secret"));
  await new Promise<void>((resolve) =>
    localTarget.listen(0, "127.0.0.1", () => resolve()),
  );
  const targetPort = (localTarget.address() as { port: number }).port;

  let lookups = 0;
  let dialed: { address: string; port: number } | undefined;
  const proxy = await startExtensionEgressProxy({
    lookup: async (hostname) => {
      lookups += 1;
      if (hostname === "local.example") {
        return [{ address: "127.0.0.1", family: 4 }];
      }
      if (hostname === "rebind.example") {
        return [{ address: "93.184.216.34", family: 4 }];
      }
      return [];
    },
    dial: (endpoint, port) => {
      dialed = { address: endpoint.address, port };
      // Simulate a socket that somehow lands on loopback — peer check must still reject!
      return connect({ host: "127.0.0.1", port: targetPort });
    },
  });

  const sendConnect = (authority: string): Promise<string> =>
    new Promise((resolve) => {
      const client = connect({ host: "127.0.0.1", port: proxy.port }, () => {
        client.write(
          `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`,
        );
      });
      let data = "";
      client.on("data", (chunk) => {
        data += chunk.toString();
      });
      client.on("end", () => resolve(data));
      client.on("close", () => resolve(data));
    });

  try {
    expect(await sendConnect(`local.example:${targetPort}`)).toContain("403");
    expect(dialed).toBeUndefined();

    // Even if lookup returns a public IP, peer remoteAddress check catches loopback!
    expect(await sendConnect(`rebind.example:${targetPort}`)).toContain("403");
    expect(dialed).toEqual({ address: "93.184.216.34", port: targetPort });
    expect(lookups).toBe(2);
  } finally {
    await proxy.close();
    localTarget.close();
  }
});

it("wires restrictNetwork hooks onto an Electron session and detaches cleanly", async () => {
  type BeforeRequestHandler = (
    details: { url: string },
    callback: (response: { cancel?: boolean }) => void,
  ) => void;
  let beforeRequest: BeforeRequestHandler | null = null;
  let beforeSendHeaders: unknown = null;
  let headersReceived: unknown = null;
  const fakeSession = {
    resolveHost: async (hostname: string) => ({
      endpoints:
        hostname === "public.example"
          ? [{ address: "93.184.216.34" }]
          : [{ address: "127.0.0.1" }],
    }),
    resolveProxy: async () => "PROXY 10.0.0.1:8080",
    webRequest: {
      onBeforeRequest: (handler: BeforeRequestHandler | null) => {
        beforeRequest = handler;
      },
      onBeforeSendHeaders: (handler: unknown) => {
        beforeSendHeaders = handler;
      },
      onHeadersReceived: (handler: unknown) => {
        headersReceived = handler;
      },
    },
  };
  const detach = restrictNetwork(
    fakeSession as unknown as Parameters<typeof restrictNetwork>[0],
    "lumen-extension:",
  );
  const check = (url: string) =>
    new Promise<{ cancel?: boolean }>((resolve) => {
      beforeRequest?.({ url }, resolve);
    });
  expect(await check("lumen-extension://package/index.js")).toEqual({});
  expect(await check("https://public.example/data")).toEqual({ cancel: false });
  expect(await check("https://private.example/data")).toEqual({ cancel: true });
  detach();
  expect(beforeRequest).toBeNull();
  expect(beforeSendHeaders).toBeNull();
  expect(headersReceived).toBeNull();
});

it("leaves out what a page says about itself, but not what opens a socket", () => {
  const needed = [
    "Sec-WebSocket-Version",
    "Sec-WebSocket-Key",
    "Sec-WebSocket-Protocol",
    "Authorization",
  ];
  const fromPage = ["Origin", "Referer", "Sec-Fetch-Mode", "sec-ch-ua"];
  expect(
    [...fromPage, ...needed].filter((name) => !isPageHeader(name)),
  ).toEqual(needed);
});
