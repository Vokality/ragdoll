import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createRegistry } from "@vokality/ragdoll-extensions";
import {
  dispatchSlotAction,
  hydrateSlotState,
  serializeSlotState,
  slotActionRequestSchema,
  createSlotState,
} from "@vokality/ragdoll-extensions/slots";
import { InlineSlotPanel } from "@vokality/ragdoll-extensions/ui";
import { createExtension } from "../../../examples/extension-weather/src/index.ts";
import "../src/styles/global.css";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const report = (error) => {
  throw error;
};
const registry = createRegistry({ now: Date.now, onListenerError: report });
const container = document.getElementById("root");
const root = createRoot(container);
const result = document.getElementById("result");
try {
  await registry.register(createExtension(), {
    host: { capabilities: new Set() },
  });
  const { slot } = registry.getSlot("weather.main");
  const snapshot = () =>
    hydrateSlotState(
      structuredClone(serializeSlotState(slot.state.getState())),
      (request) =>
        dispatchSlotAction(
          slot.state.getState(),
          slotActionRequestSchema.parse(structuredClone(request)),
        ),
    );
  const state = createSlotState(snapshot(), report);
  const unsubscribe = slot.state.subscribe(() =>
    state.replaceState(snapshot()),
  );
  await act(async () =>
    root.render(
      React.createElement(InlineSlotPanel, {
        slot: { ...slot, state },
        onClose: () => {},
      }),
    ),
  );
  if (!container.textContent.includes("Ask for the weather"))
    throw new Error("Missing empty state");
  await act(async () => {
    for (const location of ["Paris", "Tokyo"])
      await registry.executeTool("getWeather", { location });
  });
  for (const [width, expected] of [
    [360, "82°F"],
    [540, "28°C"],
  ]) {
    container.style.width = width + "px";
    const buttons = container.querySelectorAll(".slot-panel-section-action");
    buttons[1].focus();
    await act(async () => buttons[1].click());
    if (document.activeElement !== buttons[1])
      throw new Error("Unit switch lost keyboard focus");
    const readings = container.querySelectorAll(".slot-panel-item");
    if (
      !readings[0].textContent.includes("18°C") ||
      !readings[1].textContent.includes(expected)
    )
      throw new Error("Units changed in the wrong city");
    const body = container.querySelector(".slot-panel-body");
    if (
      body.scrollWidth > body.clientWidth ||
      container.scrollHeight > container.clientHeight
    )
      throw new Error("Card overflow at " + width);
  }
  unsubscribe();
  result.textContent =
    "PASS: Weather extension tool and remote card share state with independent city controls";
} catch (error) {
  result.textContent = "FAIL: " + error.stack;
} finally {
  await act(async () => root.unmount());
  await registry.destroy();
}
