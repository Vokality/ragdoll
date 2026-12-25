import { describe, expect, it } from "bun:test";
import { keepOnlySafeFeatures } from "./page-features.js";

describe("keepOnlySafeFeatures", () => {
  it("strips disallowed globals and navigator properties while preserving WinterTC APIs and nulling document prototype", () => {
    const docProto = { createElement: () => ({}) };
    const documentObject = Object.create(docProto) as Record<string, unknown>;
    const navigatorPrototype: Record<string, unknown> = {
      constructor: Object,
      language: "en-US",
      onLine: true,
      userAgent: "Lumen",
      usb: {},
      bluetooth: {},
      mediaDevices: {},
      clipboard: {},
    };
    const globalObject: Record<string, unknown> = {
      Object,
      Promise,
      fetch: () => undefined,
      URL,
      WebSocket: class {},
      setTimeout,
      localStorage: {},
      indexedDB: {},
      XMLHttpRequest: class {},
      RTCPeerConnection: class {},
      BroadcastChannel: class {},
      Worker: class {},
      open: () => null,
    };

    keepOnlySafeFeatures({
      globalObject,
      documentObject,
      navigatorPrototype,
    });

    expect(Object.getPrototypeOf(documentObject)).toBeNull();

    expect("language" in navigatorPrototype).toBe(true);
    expect("onLine" in navigatorPrototype).toBe(true);
    expect("userAgent" in navigatorPrototype).toBe(true);
    expect("usb" in navigatorPrototype).toBe(false);
    expect("bluetooth" in navigatorPrototype).toBe(false);
    expect("mediaDevices" in navigatorPrototype).toBe(false);
    expect("clipboard" in navigatorPrototype).toBe(false);

    expect("fetch" in globalObject).toBe(true);
    expect("URL" in globalObject).toBe(true);
    expect("WebSocket" in globalObject).toBe(true);
    expect("setTimeout" in globalObject).toBe(true);
    expect("localStorage" in globalObject).toBe(false);
    expect("indexedDB" in globalObject).toBe(false);
    expect("XMLHttpRequest" in globalObject).toBe(false);
    expect("RTCPeerConnection" in globalObject).toBe(false);
    expect("BroadcastChannel" in globalObject).toBe(false);
    expect("Worker" in globalObject).toBe(false);
    expect("open" in globalObject).toBe(false);
  });
});
