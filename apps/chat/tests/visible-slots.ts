import React, { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  createSlotState,
  useVisibleSlots,
  type ExtensionUISlot,
  type MutableSlotStateStore,
} from "@vokality/ragdoll-extensions/ui";
import { mustElement } from "./fixture-fakes.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type MutableSlot = ExtensionUISlot & { state: MutableSlotStateStore };

const state = () =>
  createSlotState(
    {
      badge: null,
      visible: true,
      panel: { type: "list", title: "Tasks", items: [] },
    },
    (error) => {
      throw error;
    },
  );
const root = createRoot(mustElement("root"));
let visible: ExtensionUISlot[] = [];
function Sample({
  slots,
  hideBeforeSubscribe = false,
}: {
  slots: MutableSlot[];
  hideBeforeSubscribe?: boolean;
}) {
  const value = useVisibleSlots(slots);
  useLayoutEffect(() => {
    visible = value;
  });
  useLayoutEffect(() => {
    const first = slots[0];
    if (hideBeforeSubscribe && first)
      first.state.replaceState({
        ...first.state.getState(),
        visible: false,
      });
  }, [slots, hideBeforeSubscribe]);
  return null;
}

try {
  const old: MutableSlot = {
    id: "tasks",
    label: "Old",
    icon: "checklist",
    priority: 1,
    state: state(),
  };
  await act(async () =>
    root.render(React.createElement(Sample, { slots: [old] })),
  );
  const replacement: MutableSlot = { ...old, label: "New", state: state() };
  await act(async () =>
    root.render(React.createElement(Sample, { slots: [replacement] })),
  );
  check(
    visible[0] === replacement,
    "Same-id replacement retained the old slot",
  );
  await act(async () =>
    replacement.state.replaceState({
      ...replacement.state.getState(),
      visible: false,
    }),
  );
  check(visible.length === 0, "Replacement state changes were missed");
  const early: MutableSlot = { ...old, state: state() };
  await act(async () =>
    root.render(
      React.createElement(Sample, {
        key: "early",
        slots: [early],
        hideBeforeSubscribe: true,
      }),
    ),
  );
  check(visible.length === 0, "Pre-subscription visibility update was missed");
  mustElement("result").textContent =
    "PASS: slot replacement, live visibility, and pre-subscription updates";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  throw error;
} finally {
  await act(async () => root.unmount());
}
