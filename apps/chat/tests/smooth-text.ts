import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { useSmoothText } from "../src/hooks/use-smooth-text.ts";
import { mustElement } from "./fixture-fakes.ts";

const originalRequest = window.requestAnimationFrame;
const originalCancel = window.cancelAnimationFrame;
const originalNow = Object.getOwnPropertyDescriptor(performance, "now");
Object.defineProperty(performance, "now", {
  configurable: true,
  value: () => 0,
});
const callbacks = new Map<number, FrameRequestCallback>();
let nextId = 0;
window.requestAnimationFrame = (callback) => {
  callbacks.set(++nextId, callback);
  return nextId;
};
window.cancelAnimationFrame = (id) => {
  callbacks.delete(id);
};
const root = createRoot(mustElement("root"));

function Sample({ id }: { id: string }) {
  const text = useSmoothText("A short streaming reply for comparison.", true);
  return React.createElement("output", { id }, text);
}

try {
  flushSync(() =>
    root.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(
          StrictMode,
          null,
          React.createElement(Sample, { id: "strict" }),
        ),
        React.createElement(Sample, { id: "normal" }),
      ),
    ),
  );
  const start = performance.now();
  const early = [...callbacks.values()];
  callbacks.clear();
  flushSync(() => {
    for (const callback of early) callback(start - 12);
  });
  if ((mustElement("strict").textContent ?? "").length)
    throw new Error("A frame before effect setup exposed the end of the reply");
  for (let frame = 1; frame <= 90; frame++) {
    const pending = [...callbacks.values()];
    callbacks.clear();
    flushSync(() => {
      for (const callback of pending) callback(start + (frame * 1000) / 60);
    });
    if (
      mustElement("strict").textContent !== mustElement("normal").textContent
    ) {
      throw new Error(`Strict Mode diverged at frame ${frame}`);
    }
  }
  if (!(mustElement("strict").textContent ?? "").endsWith("comparison."))
    throw new Error("Reveal did not finish");
  mustElement("result").textContent =
    "PASS: Strict Mode and normal reveal match across 90 frames";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  throw error;
} finally {
  root.unmount();
  window.requestAnimationFrame = originalRequest;
  window.cancelAnimationFrame = originalCancel;
  if (originalNow) Object.defineProperty(performance, "now", originalNow);
  else Reflect.deleteProperty(performance, "now");
}
