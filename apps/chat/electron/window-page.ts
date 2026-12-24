import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { net, protocol } from "electron";

/** The window's own page. A page from file:// could read any file of the user. */
export const WINDOW_SCHEME = "lumen";
const HOST = "window";
export const WINDOW_URL = `${WINDOW_SCHEME}://${HOST}/index.html`;

/** The build puts every file of the page in one folder. */
export function serveWindowPage(folder: string): () => void {
  protocol.handle(WINDOW_SCHEME, (request) => {
    const { host, pathname } = new URL(request.url);
    const [name = ""] = /^[\w-]+(\.[\w-]+)+$/.exec(pathname.slice(1)) ?? [];
    if (host !== HOST || !name) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(join(folder, name)).href);
  });
  return () => protocol.unhandle(WINDOW_SCHEME);
}
