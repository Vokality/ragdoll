/*
 * What an extension's page offers. A page can do hundreds of things that reach
 * the app, the graphics process or the local network around Lumen's limits, and
 * every version of Chromium adds more. So this lists what stays, not what goes.
 */

/** JavaScript itself. */
const LANGUAGE = [
  "AggregateError",
  "Array",
  "ArrayBuffer",
  "AsyncDisposableStack",
  "Atomics",
  "BigInt",
  "BigInt64Array",
  "BigUint64Array",
  "Boolean",
  "DataView",
  "Date",
  "DisposableStack",
  "Error",
  "EvalError",
  "FinalizationRegistry",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "Function",
  "Infinity",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "Intl",
  "Iterator",
  "JSON",
  "Map",
  "Math",
  "NaN",
  "Number",
  "Object",
  "Promise",
  "Proxy",
  "RangeError",
  "ReferenceError",
  "Reflect",
  "RegExp",
  "Set",
  "SharedArrayBuffer",
  "String",
  "SuppressedError",
  "Symbol",
  "SyntaxError",
  "Temporal",
  "TypeError",
  "URIError",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "WeakMap",
  "WeakRef",
  "WeakSet",
  "WebAssembly",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "escape",
  "eval",
  "globalThis",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "undefined",
  "unescape",
];

/**
 * The web features that JavaScript servers share too, as WinterTC lists them,
 * and live connections.
 */
const WEB = [
  "AbortController",
  "AbortSignal",
  "Blob",
  "ByteLengthQueuingStrategy",
  "CloseEvent",
  "CompressionStream",
  "CountQueuingStrategy",
  "Crypto",
  "CryptoKey",
  "CustomEvent",
  "DOMException",
  "DecompressionStream",
  "ErrorEvent",
  "Event",
  "EventSource",
  "EventTarget",
  "File",
  "FormData",
  "Headers",
  "MessageChannel",
  "MessageEvent",
  "MessagePort",
  "Performance",
  "PromiseRejectionEvent",
  "ReadableByteStreamController",
  "ReadableStream",
  "ReadableStreamBYOBReader",
  "ReadableStreamBYOBRequest",
  "ReadableStreamDefaultController",
  "ReadableStreamDefaultReader",
  "Request",
  "Response",
  "SubtleCrypto",
  "TextDecoder",
  "TextDecoderStream",
  "TextEncoder",
  "TextEncoderStream",
  "TransformStream",
  "TransformStreamDefaultController",
  "URL",
  "URLPattern",
  "URLSearchParams",
  "WebSocket",
  "WritableStream",
  "WritableStreamDefaultController",
  "WritableStreamDefaultWriter",
  "atob",
  "btoa",
  "clearInterval",
  "clearTimeout",
  "console",
  "crypto",
  "fetch",
  "isSecureContext",
  "navigator",
  "performance",
  "queueMicrotask",
  "reportError",
  "self",
  "setInterval",
  "setTimeout",
  "structuredClone",
];

const NAVIGATOR = [
  "constructor",
  "hardwareConcurrency",
  "language",
  "languages",
  "onLine",
  "userAgent",
];

function keepOnly(target: object, names: readonly string[]): void {
  const kept = new Set(names);
  for (const name of Object.getOwnPropertyNames(target))
    if (!kept.has(name)) Reflect.deleteProperty(target, name);
}

export interface PageFeatureTargets {
  globalObject: object;
  documentObject: object;
  navigatorPrototype: object;
}

/** Runs before any code of the extension, which cannot get anything back. */
export function keepOnlySafeFeatures(
  targets: PageFeatureTargets = {
    globalObject: globalThis,
    documentObject: document,
    navigatorPrototype: Navigator.prototype,
  },
): void {
  // Browsers do not allow deleting `document`. Without a prototype it can do nothing.
  Object.setPrototypeOf(targets.documentObject, null);
  keepOnly(targets.navigatorPrototype, NAVIGATOR);
  keepOnly(targets.globalObject, [...LANGUAGE, ...WEB]);
}
