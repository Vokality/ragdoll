import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  InlineSlotPanel,
  SlotButtonStateless,
} from "@vokality/ragdoll-extensions/ui";
import {
  createRegistry,
  serializeSlotState,
  serializeCanvasSvg,
  type MutableSlotStateStore,
  type SlotStateStore,
} from "@vokality/ragdoll-extensions";
import { createExtension } from "@vokality/ragdoll-extension-canvas";
import { mustElement, mustQuery } from "./fixture-fakes.ts";
import "../src/styles/global.css";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function isMutableSlotState(
  store: SlotStateStore,
): store is MutableSlotStateStore {
  return "replaceState" in store && typeof store.replaceState === "function";
}

const root = createRoot(mustElement("root"));
const registry = createRegistry({
  now: Date.now,
  onListenerError: (error) => {
    throw error;
  },
});

try {
  await registry.register(createExtension(), {
    host: {
      capabilities: new Set(["storage", "logger"]),
      storage: {
        read: async () => undefined,
        write: async () => {},
        delete: async () => {},
        list: async () => [],
      },
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    },
  });
  const slotEntry = registry.getSlot("canvas.main");
  check(slotEntry, "Canvas slot is missing");
  const { slot } = slotEntry;
  await act(async () =>
    root.render(
      React.createElement(SlotButtonStateless, {
        icon: "canvas",
        label: "Canvas",
      }),
    ),
  );
  check(
    document.querySelector('button[aria-label="Canvas"] svg path'),
    "Canvas toolbar icon is missing",
  );
  await registry.executeTool("canvas_draw", {
    expectedRevision: 0,
    removeIds: [],
    elements: [
      {
        id: "box",
        type: "rect",
        x: 40,
        y: 80,
        width: 180,
        height: 140,
        radius: 20,
        fill: "#0891b2",
        stroke: "none",
        strokeWidth: 0,
        opacity: 1,
      },
      {
        id: "sun",
        type: "ellipse",
        cx: 460,
        cy: 150,
        rx: 60,
        ry: 60,
        fill: "#f59e0b",
        stroke: "none",
        strokeWidth: 0,
        opacity: 1,
      },
      {
        id: "arrow",
        type: "path",
        d: "M240 150 L370 150 M355 135 L370 150 L355 165",
        fill: "none",
        stroke: "#334155",
        strokeWidth: 5,
        opacity: 1,
      },
      {
        id: "text",
        type: "text",
        x: 320,
        y: 320,
        text: "Draw something together",
        fontSize: 28,
        anchor: "middle",
        fill: "#334155",
        stroke: "none",
        strokeWidth: 0,
        opacity: 1,
      },
    ],
  });
  for (const width of [360, 440]) {
    await act(async () =>
      root.render(
        React.createElement(
          "div",
          {
            style: {
              width,
              height: 300,
              display: "flex",
              flexDirection: "column",
            },
          },
          React.createElement(InlineSlotPanel, {
            slot,
            onClose: () => {},
          }),
        ),
      ),
    );
    const svg = mustQuery<SVGSVGElement>(".slot-panel-canvas svg");
    check(
      svg.getAttribute("viewBox") === "0 0 640 400",
      "Missing document coordinates",
    );
    check(
      svg.querySelectorAll("text").length === 1 &&
        svg.querySelectorAll("path").length === 1,
      "Missing drawing elements",
    );
    const bounds = svg.getBoundingClientRect();
    const header = mustQuery("header").getBoundingClientRect();
    const footer = mustQuery("footer").getBoundingClientRect();
    check(
      bounds.height > 100 &&
        bounds.top >= header.bottom &&
        bounds.bottom <= footer.top + 1,
      "Canvas overlaps card controls",
    );
    check(bounds.width <= width, "Canvas exceeds card width");
    const panel = slot.state.getState().panel;
    check(panel.type === "canvas", "Expected canvas panel");
    const exported = serializeCanvasSvg(panel.document);
    const parsed = new DOMParser().parseFromString(exported, "image/svg+xml");
    check(
      !parsed.querySelector("parsererror") &&
        parsed.querySelector("text")?.textContent === "Draw something together",
      "SVG export is invalid",
    );
  }
  const svg = mustQuery<SVGSVGElement>(".slot-panel-canvas svg");
  const expand = [
    ...document.querySelectorAll<HTMLButtonElement>("footer button"),
  ].find((b) => b.textContent === "Expand");
  check(expand, "Expand button is missing");
  expand.focus();
  await act(async () => expand.click());
  const viewer = mustQuery<HTMLDialogElement>("dialog[open]");
  check(
    mustQuery<SVGSVGElement>("svg[role=img]", viewer).getBoundingClientRect()
      .height > svg.getBoundingClientRect().height,
    "Expanded view is not larger",
  );
  await act(async () => {
    const closed = new Promise<void>((resolve) =>
      viewer.addEventListener("close", () => resolve(), { once: true }),
    );
    mustQuery<HTMLButtonElement>("button", viewer).click();
    await closed;
  });
  check(
    !viewer.querySelector("svg[role=img]"),
    "Closed viewer kept its drawing",
  );
  check(
    !viewer.open && document.activeElement === expand,
    "Closing expanded view lost focus",
  );
  const playback = () => svg.getAnimations({ subtree: true });
  check(playback().length === 0, "Opening Canvas replayed a saved edit");
  const serialized = structuredClone(serializeSlotState(slot.state.getState()));
  check(
    serialized.panel.type === "canvas" &&
      serialized.panel.document.elements.length === 4,
    "Drawing lost across IPC",
  );
  const [, sun, arrow] = serialized.panel.document.elements;
  check(
    sun?.type === "ellipse" && arrow?.type === "path",
    "Missing sun or arrow element",
  );
  await act(async () => {
    const result = await registry.executeTool("canvas_draw", {
      expectedRevision: 1,
      elements: [
        { ...arrow, d: "M40 80 Q320 380 560 80" },
        { ...sun, cx: 520 },
      ],
      removeIds: [],
    });
    check(result.success, "Edit failed");
  });
  const edit = serializeSlotState(slot.state.getState()).panel;
  check(
    edit.type === "canvas" &&
      edit.change?.revision === 2 &&
      edit.change.ids.join(",") === "arrow,sun",
    "Lost edit order during serialization",
  );
  check(
    serializeCanvasSvg(edit.document).includes("Q320 380") &&
      !serializeCanvasSvg(edit.document).includes("pencil"),
    "Export waited for or included animation",
  );
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const stroke = mustQuery("[data-change-id=arrow]", svg).getAnimations()[0];
    const fill = mustQuery("[data-change-id=sun]", svg).getAnimations()[0];
    const strokeEffect =
      stroke?.effect instanceof KeyframeEffect ? stroke.effect : null;
    const fillEffect =
      fill?.effect instanceof KeyframeEffect ? fill.effect : null;
    const strokeDelay = strokeEffect?.getTiming().delay;
    const fillDelay = fillEffect?.getTiming().delay;
    check(
      stroke &&
        fill &&
        strokeEffect &&
        typeof strokeDelay === "number" &&
        typeof fillDelay === "number" &&
        strokeDelay < fillDelay &&
        playback().length === 3,
      "Expected a pencil and two edits in tool order",
    );
    stroke.pause();
    stroke.currentTime = 220;
    const strokeTarget = strokeEffect.target;
    check(strokeTarget, "Stroke animation target is missing");
    const offset = parseFloat(getComputedStyle(strokeTarget).strokeDashoffset);
    check(offset > 0 && offset < 1, "Stroke did not trace");
    check(isMutableSlotState(slot.state), "Canvas slot state is not mutable");
    const mutableState = slot.state;
    const currentState = mutableState.getState();
    check(currentState.panel.type === "canvas", "Expected canvas panel");
    const currentPanel = currentState.panel;
    await act(async () =>
      mutableState.replaceState({
        ...currentState,
        panel: {
          ...currentPanel,
          change: structuredClone(edit.change),
        },
      }),
    );
    check(
      playback().includes(stroke),
      "Updating the same revision restarted playback",
    );
  }
  const clearButton = [
    ...document.querySelectorAll<HTMLButtonElement>("footer button"),
  ].find((button) => button.textContent === "Clear");
  check(clearButton, "Clear button is missing");
  await act(async () => clearButton.click());
  check(
    svg.querySelectorAll("text").length === 0,
    "Clear did not update canvas",
  );
  const undoButton = [
    ...document.querySelectorAll<HTMLButtonElement>("footer button"),
  ].find((button) => button.textContent === "Undo");
  check(undoButton, "Undo button is missing");
  await act(async () => undoButton.click());
  check(
    svg.querySelectorAll("text").length === 1,
    "Undo did not restore drawing",
  );
  check(playback().length === 0, "Undo replayed the drawing");
  const originalMedia = window.matchMedia;
  try {
    window.matchMedia = (query: string): MediaQueryList => ({
      matches: true,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    });
    await act(async () => {
      await registry.executeTool("canvas_draw", {
        expectedRevision: 4,
        elements: [arrow],
        removeIds: [],
      });
    });
    check(
      mustQuery("path", svg).getAttribute("d") === arrow.d &&
        playback().length === 0,
      "Reduced motion delayed the edit",
    );
  } finally {
    window.matchMedia = originalMedia;
  }
  await act(async () => root.unmount());
  await registry.destroy();
  mustElement("result").textContent =
    "PASS: canvas geometry, drawing tools, SVG export, serialization, clear and undo at compact card sizes";
} catch (error) {
  mustElement("result").textContent =
    "FAIL: " +
    (error instanceof Error ? (error.stack ?? error.message) : String(error));
}
