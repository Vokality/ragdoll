import type { Session } from "electron";
import { BlockList, isIP } from "node:net";

/**
 * This computer, the networks behind it, and addresses that are never one
 * public server. IANA keeps the lists of these special ranges. 198.18.0.0/15 and
 * fc00::/8 are on them too, but proxies such as Clash and sing-box use them for
 * every website.
 */
const localAddresses = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  localAddresses.addSubnet(network, prefix, "ipv4");
  // The same address written for networks that translate IPv4 or tunnel it.
  const [a = 0, b = 0, c = 0, d = 0] = network.split(".").map(Number);
  const groups = `${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`;
  localAddresses.addSubnet(`64:ff9b::${groups}`, 96 + prefix, "ipv6");
  localAddresses.addSubnet(`2002:${groups}::`, 16 + prefix, "ipv6");
}
for (const [network, prefix] of [
  ["::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["fd00::", 8],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const)
  localAddresses.addSubnet(network, prefix, "ipv6");

export function isLocalAddress(address: string): boolean {
  const family = isIP(address);
  return (
    family !== 0 &&
    localAddresses.check(address, family === 6 ? "ipv6" : "ipv4")
  );
}

/** How this computer reaches a server. */
export interface NetworkRoute {
  addresses(hostname: string): Promise<readonly string[]>;
  usesProxy(url: string): Promise<boolean>;
}

/** Whether an extension may contact this address. */
export async function isPublicUrl(
  url: string,
  route: NetworkRoute,
): Promise<boolean> {
  const { protocol, hostname } = new URL(url);
  if (protocol !== "https:" && protocol !== "wss:") return false;
  const host = hostname.replace(/^\[|\]$/gu, "");
  const isPublic = (address: string) => !isLocalAddress(address);
  if (isIP(host)) return isPublic(host);
  try {
    const addresses = await route.addresses(host);
    if (addresses.length > 0) return addresses.every(isPublic);
  } catch {
    // Fall through to the proxy check below when this host cannot resolve the name.
  }
  // Behind a proxy, often only the proxy can look names up.
  return route.usesProxy(url);
}

/** What only a web page says about itself. A socket cannot open without its own. */
export function isPageHeader(name: string): boolean {
  return /^(?:origin$|referer$|sec-(?!websocket-))/iu.test(name);
}

/**
 * Extensions may use the public internet and nothing nearer. Servers answer
 * them as they answer an app, without the rules meant for web pages.
 */
export function restrictNetwork(session: Session, ownScheme: string): void {
  const { webRequest } = session;
  const route: NetworkRoute = {
    addresses: async (hostname) =>
      (await session.resolveHost(hostname)).endpoints.map(
        ({ address }) => address,
      ),
    usesProxy: async (url) =>
      !(await session.resolveProxy(url)).startsWith("DIRECT"),
  };
  webRequest.onBeforeRequest(({ url }, answer) => {
    if (new URL(url).protocol === ownScheme) {
      answer({});
      return;
    }
    isPublicUrl(url, route).then(
      (allowed) => answer({ cancel: !allowed }),
      () => answer({ cancel: true }),
    );
  });
  webRequest.onBeforeSendHeaders(({ requestHeaders }, answer) => {
    answer({
      requestHeaders: Object.fromEntries(
        Object.entries(requestHeaders).filter(([name]) => !isPageHeader(name)),
      ),
    });
  });
  webRequest.onHeadersReceived(
    ({ url, method, responseHeaders = {} }, answer) => {
      if (new URL(url).protocol === ownScheme) {
        answer({});
        return;
      }
      const headers = Object.entries(responseHeaders).filter(
        ([name]) => !/^access-control-/iu.test(name),
      );
      answer({
        responseHeaders: {
          ...Object.fromEntries(headers),
          "Access-Control-Allow-Origin": ["*"],
          "Access-Control-Allow-Headers": ["*, authorization"],
          "Access-Control-Allow-Methods": ["*"],
          "Access-Control-Expose-Headers": ["*"],
        },
        // The browser asks first whether it may send a request like this one.
        ...(method === "OPTIONS"
          ? { statusLine: "HTTP/1.1 204 No Content" }
          : {}),
      });
    },
  );
}
