import { describe, expect, it } from "bun:test";
import {
  isAllowedMainFramePermission,
  isAllowedSubframeNavigation,
  isWindowOpenAllowedFromFrame,
} from "./window-security.js";

describe("WindowService security policies", () => {
  it("allows only clipboard permissions on the main frame and denies all subframe permissions", () => {
    expect(isAllowedMainFramePermission("clipboard-read", true)).toBe(true);
    expect(
      isAllowedMainFramePermission("clipboard-sanitized-write", true),
    ).toBe(true);

    for (const permission of [
      "media",
      "geolocation",
      "notifications",
      "midi",
      "midiSysex",
      "pointerLock",
      "fullscreen",
      "openExternal",
      "hid",
      "usb",
      "serial",
    ]) {
      expect(isAllowedMainFramePermission(permission, true)).toBe(false);
    }

    expect(isAllowedMainFramePermission("clipboard-read", false)).toBe(false);
    expect(
      isAllowedMainFramePermission("clipboard-sanitized-write", false),
    ).toBe(false);
    expect(isAllowedMainFramePermission("media", false)).toBe(false);
  });

  it("restricts subframe navigations to the owning lumen-app origin", () => {
    expect(
      isAllowedSubframeNavigation("lumen-app://view-1/", undefined, true),
    ).toBe(true);
    expect(
      isAllowedSubframeNavigation(
        "lumen-app://view-1/",
        "lumen-app://view-1/",
        false,
      ),
    ).toBe(true);

    expect(
      isAllowedSubframeNavigation(
        "lumen-app://view-2/",
        "lumen-app://view-1/",
        false,
      ),
    ).toBe(false);
    expect(
      isAllowedSubframeNavigation(
        "lumen-app://view-1/nested",
        "lumen-app://view-1/",
        false,
      ),
    ).toBe(false);
    expect(
      isAllowedSubframeNavigation(
        "https://evil.example/",
        "lumen-app://view-1/",
        false,
      ),
    ).toBe(false);
    expect(
      isAllowedSubframeNavigation(
        "file:///etc/passwd",
        "lumen-app://view-1/",
        true,
      ),
    ).toBe(false);
    expect(
      isAllowedSubframeNavigation(
        "lumen://window/index.html",
        "lumen-app://view-1/",
        true,
      ),
    ).toBe(false);
    expect(
      isAllowedSubframeNavigation("not a url", "lumen-app://view-1/", false),
    ).toBe(false);
  });

  it("blocks window.open from subframes and allows main-frame external links", () => {
    expect(
      isWindowOpenAllowedFromFrame("", "lumen://window/index.html", false),
    ).toBe(true);
    expect(
      isWindowOpenAllowedFromFrame(
        "lumen://window/index.html",
        "lumen://window/index.html",
        false,
      ),
    ).toBe(true);

    expect(
      isWindowOpenAllowedFromFrame(
        "lumen-app://view-1/",
        "lumen://window/index.html",
        false,
      ),
    ).toBe(false);
    expect(
      isWindowOpenAllowedFromFrame("", "lumen://window/index.html", true),
    ).toBe(false);
    expect(
      isWindowOpenAllowedFromFrame(
        "https://evil.example/",
        "lumen://window/index.html",
        false,
      ),
    ).toBe(false);
    expect(
      isWindowOpenAllowedFromFrame(
        "lumen://other/index.html",
        "lumen://window/index.html",
        false,
      ),
    ).toBe(false);
  });
});
