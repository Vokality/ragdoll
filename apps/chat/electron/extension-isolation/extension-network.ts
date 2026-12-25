import type { Session } from "electron";
import { lookup as dnsLookup } from "node:dns/promises";
import { createServer, type Server } from "node:http";
import { BlockList, connect, isIP, type Socket } from "node:net";
import type { Duplex } from "node:stream";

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

export interface PublicUrlOptions {
  /**
   * Only allow unresolved hostnames through a configured proxy when an
   * explicit safe proxy policy opts in. Defaults to false (fail closed).
   */
  allowUnresolvedViaProxy?: boolean;
}

/** Whether an extension may contact this address. Fails closed on DNS failure. */
export async function isPublicUrl(
  url: string,
  route: NetworkRoute,
  options: PublicUrlOptions = {},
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
    // Unresolvable hostnames fail closed unless explicitly permitted via proxy.
  }
  return options.allowUnresolvedViaProxy === true
    ? route.usesProxy(url)
    : false;
}

/** What only a web page says about itself. A socket cannot open without its own. */
export function isPageHeader(name: string): boolean {
  return /^(?:origin$|referer$|sec-(?!websocket-))/iu.test(name);
}

export interface ResolvedEndpoint {
  address: string;
  family: 4 | 6;
}

export type HostLookup = (
  hostname: string,
) => Promise<readonly ResolvedEndpoint[]>;

function parseConnectTarget(
  authority: string,
): { host: string; port: number } | null {
  if (!authority) return null;
  let host: string;
  let portText: string;
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]:");
    if (end < 0) return null;
    host = authority.slice(1, end);
    portText = authority.slice(end + 2);
  } else {
    const colon = authority.lastIndexOf(":");
    if (colon <= 0) return null;
    host = authority.slice(0, colon);
    portText = authority.slice(colon + 1);
  }
  if (!host || !/^\d{1,5}$/u.test(portText)) return null;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

/**
 * Resolve a target hostname once and return a validated public IP endpoint.
 * Returns null if the host resolves to no addresses or any local/private IP.
 */
export async function resolvePublicEndpoint(
  host: string,
  lookup: HostLookup = defaultHostLookup,
): Promise<ResolvedEndpoint | null> {
  const ipVersion = isIP(host);
  if (ipVersion === 4 || ipVersion === 6) {
    return isLocalAddress(host) ? null : { address: host, family: ipVersion };
  }
  let endpoints: readonly ResolvedEndpoint[];
  try {
    endpoints = await lookup(host);
  } catch {
    return null;
  }
  if (endpoints.length === 0) return null;
  if (endpoints.some(({ address }) => isLocalAddress(address))) return null;
  return endpoints[0] ?? null;
}

async function defaultHostLookup(
  hostname: string,
): Promise<readonly ResolvedEndpoint[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results
    .filter(
      (entry): entry is { address: string; family: 4 | 6 } =>
        entry.family === 4 || entry.family === 6,
    )
    .map(({ address, family }) => ({ address, family }));
}

export interface ExtensionEgressProxy {
  readonly port: number;
  readonly proxyRules: string;
  close(): Promise<void>;
}

/**
 * Localhost-only CONNECT tunnel that resolves DNS once, rejects any
 * private/local address, and dials the validated IP directly so DNS rebinding
 * between pre-flight check and socket connection is impossible.
 */
export async function startExtensionEgressProxy(
  options: {
    lookup?: HostLookup;
    dial?: (endpoint: ResolvedEndpoint, port: number) => Socket;
  } = {},
): Promise<ExtensionEgressProxy> {
  const lookup = options.lookup ?? defaultHostLookup;
  const dial =
    options.dial ??
    ((endpoint, port) =>
      connect({ host: endpoint.address, port, family: endpoint.family }));
  const sockets = new Set<Duplex>();

  const server: Server = createServer((_req, res) => {
    res.writeHead(403, { Connection: "close" });
    res.end();
  });

  server.on("connect", (req, clientSocket, head) => {
    sockets.add(clientSocket);
    clientSocket.once("close", () => sockets.delete(clientSocket));

    const reject = (status: string) => {
      if (!clientSocket.destroyed) {
        clientSocket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      }
    };

    const target = parseConnectTarget(req.url ?? "");
    if (!target) {
      reject("400 Bad Request");
      return;
    }

    void resolvePublicEndpoint(target.host, lookup).then(
      (endpoint) => {
        if (clientSocket.destroyed) return;
        if (!endpoint) {
          reject("403 Forbidden");
          return;
        }
        const upstream = dial(endpoint, target.port);
        sockets.add(upstream);
        upstream.once("close", () => sockets.delete(upstream));

        let established = false;
        upstream.once("connect", () => {
          const peer = upstream.remoteAddress;
          if (!peer || isLocalAddress(peer)) {
            upstream.destroy();
            reject("403 Forbidden");
            return;
          }
          established = true;
          if (clientSocket.destroyed) {
            upstream.destroy();
            return;
          }
          clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head.length > 0) upstream.write(head);
          upstream.pipe(clientSocket);
          clientSocket.pipe(upstream);
        });
        upstream.once("error", () => {
          if (!established) reject("502 Bad Gateway");
          else clientSocket.destroy();
        });
        clientSocket.once("error", () => upstream.destroy());
        clientSocket.once("close", () => upstream.destroy());
      },
      () => reject("403 Forbidden"),
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Extension egress proxy failed to bind to loopback");
  }
  const { port } = address;
  return {
    port,
    proxyRules: `http=127.0.0.1:${port};https=127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        sockets.clear();
        server.close(() => resolve());
      }),
  };
}

/**
 * Extensions may use the public internet and nothing nearer. Servers answer
 * them as they answer an app, without the rules meant for web pages.
 */
export function restrictNetwork(
  session: Session,
  ownScheme: string,
  options: { proxyReady?: Promise<void> } = {},
): () => void {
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
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      answer({ cancel: true });
      return;
    }
    if (parsed.protocol === ownScheme) {
      answer({});
      return;
    }
    void (async () => {
      if (options.proxyReady) await options.proxyReady;
      return isPublicUrl(url, route);
    })().then(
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
  return () => {
    webRequest.onBeforeRequest(null);
    webRequest.onBeforeSendHeaders(null);
    webRequest.onHeadersReceived(null);
  };
}
