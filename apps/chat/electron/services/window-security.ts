const APP_PROTOCOL = "lumen-app:";

const ALLOWED_MAIN_FRAME_PERMISSIONS = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
]);

export function isAllowedMainFramePermission(
  permission: string,
  isMainFrame: boolean,
): boolean {
  return isMainFrame && ALLOWED_MAIN_FRAME_PERMISSIONS.has(permission);
}

function sameSchemeAndHost(a: URL, b: URL): boolean {
  return a.protocol === b.protocol && a.host !== "" && a.host === b.host;
}

export function isAllowedSubframeNavigation(
  nextUrl: string,
  currentFrameUrl: string | undefined,
  initiatedByMainFrame: boolean,
): boolean {
  try {
    const next = new URL(nextUrl);
    if (next.protocol !== APP_PROTOCOL || !next.host || next.pathname !== "/") {
      return false;
    }
    if (initiatedByMainFrame) return true;
    if (!currentFrameUrl) return false;
    const current = new URL(currentFrameUrl);
    return (
      current.protocol === APP_PROTOCOL && sameSchemeAndHost(current, next)
    );
  } catch {
    return false;
  }
}

export function isWindowOpenAllowedFromFrame(
  referrerUrl: string,
  mainPageUrl: string,
  subframeFocused: boolean,
): boolean {
  if (subframeFocused) return false;
  if (!referrerUrl) return true;
  try {
    const referrer = new URL(referrerUrl);
    if (referrer.protocol === APP_PROTOCOL) return false;
    const main = new URL(mainPageUrl);
    return sameSchemeAndHost(referrer, main);
  } catch {
    return false;
  }
}
