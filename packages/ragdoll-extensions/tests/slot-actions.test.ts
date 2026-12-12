import { expect, it } from "bun:test";
import {
  dispatchSlotAction,
  hydrateSlotState,
  serializeSlotState,
  slotActionRequestSchema,
  type SlotState,
} from "../src/slots.js";

it("keeps section-local action and item IDs distinct through a remote host", async () => {
  const calls: string[] = [];
  const state: SlotState = {
    badge: null,
    visible: true,
    panel: {
      type: "list",
      title: "Projects",
      sections: ["first", "second"].map((id) => ({
        id,
        title: id,
        actions: [
          {
            id: "done",
            label: "Done",
            onClick() {
              calls.push(id);
            },
          },
        ],
        items: [
          {
            id: "row",
            label: "Row",
            onClick() {
              calls.push(id + " click");
            },
            onToggle() {
              calls.push(id + " toggle");
            },
          },
        ],
      })),
    },
  };
  const { panel } = hydrateSlotState(
    structuredClone(serializeSlotState(state)),
    (request) =>
      dispatchSlotAction(
        state,
        slotActionRequestSchema.parse(structuredClone(request)),
      ),
  );
  if (panel.type !== "list") throw new Error("Expected list");
  const section = panel.sections?.[1];
  await section?.actions?.[0]?.onClick();
  await section?.items[0]?.onClick?.();
  await section?.items[0]?.onToggle?.();
  expect(calls).toEqual(["second", "second click", "second toggle"]);
  expect(
    slotActionRequestSchema.safeParse({
      actionType: "section-action",
      actionId: "done",
    }).success,
  ).toBe(false);
  await expect(
    dispatchSlotAction(state, { actionType: "item-click", actionId: "row" }),
  ).rejects.toThrow("Action not found");
});

it("checks visibility, ambiguity and enabled state at invocation time", async () => {
  let calls = 0;
  const action = {
    id: "a",
    label: "Apply",
    onClick() {
      calls++;
    },
  };
  const state: SlotState = {
    visible: true,
    badge: null,
    panel: { type: "document", title: "Example", body: "", actions: [action] },
  };
  const remote = hydrateSlotState(serializeSlotState(state), (request) =>
    dispatchSlotAction(state, request),
  );
  const click = remote.panel.actions?.[0]?.onClick;
  if (!click) throw new Error("Missing action");
  state.visible = false;
  await expect(click()).rejects.toThrow("no longer available");
  state.visible = true;
  state.panel.actions = [action, action];
  await expect(click()).rejects.toThrow("Action not found");
  state.panel.actions = [{ ...action, disabled: true }];
  await expect(click()).rejects.toThrow("Action not found");
  expect(calls).toBe(0);
});

it("rejects scene targets that reference a missing control or duplicate subject", () => {
  const subject = {
    id: "rose",
    label: "Rose",
    art: "flower",
    detail: "In full bloom",
    hue: "rose",
    actionId: "water",
  } as const;
  const panel = {
    type: "scene",
    title: "Garden",
    scene: {
      sky: "clear",
      night: false,
      counter: { value: 1, label: "flower" },
      focusId: "rose",
      guide: { title: "Care", body: "Water once." },
      subjects: [subject],
    },
  } as const;
  const snapshot = (subjects: (typeof subject)[]) =>
    serializeSlotState({
      visible: true,
      badge: null,
      panel: { ...panel, scene: { ...panel.scene, subjects } },
    });
  expect(() => snapshot([subject])).toThrow("unique panel controls");
  expect(() => snapshot([subject, subject])).toThrow("distinct IDs");
});
