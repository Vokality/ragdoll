import { protocol } from "electron";
import type { AppDocument } from "./services/mcp-app.js";

/** The page's Content-Security-Policy allows frames from this scheme only. */
const APP_SCHEME = "lumen-app";

/** Must run before Electron is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

/** Each view gets its own origin, so no two share storage or can reach another. */
export function getAppOrigin(viewId: string): string {
  return `${APP_SCHEME}://${viewId}`;
}

export function serveAppDocuments(
  find: (viewId: string) => AppDocument | undefined,
): () => void {
  protocol.handle(APP_SCHEME, (request) => {
    const { hostname, pathname } = new URL(request.url);
    const document = pathname === "/" ? find(hostname) : undefined;
    if (!document) return new Response(null, { status: 404 });
    return new Response(document.html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": document.contentSecurityPolicy,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
      },
    });
  });
  return () => protocol.unhandle(APP_SCHEME);
}
