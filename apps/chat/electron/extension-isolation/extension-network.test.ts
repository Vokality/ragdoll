import { expect, it } from "bun:test";
import {
  isLocalAddress,
  isPageHeader,
  isPublicUrl,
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

  // A name this computer cannot look up is left to the proxy, if there is one.
  const unknown = "https://unknown.example.com/";
  expect(await isPublicUrl(unknown, route(true))).toBe(true);
  expect(await isPublicUrl(unknown, route(false))).toBe(false);
  expect(await isPublicUrl("https://localhost/", route(true))).toBe(false);

  // Empty DNS results never pass as public without a proxy.
  const emptyRoute = (proxied: boolean) => ({
    addresses: async () => [],
    usesProxy: async () => proxied,
  });
  expect(await isPublicUrl("https://empty.example.com/", emptyRoute(false))).toBe(
    false,
  );
  expect(await isPublicUrl("https://empty.example.com/", emptyRoute(true))).toBe(
    true,
  );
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
