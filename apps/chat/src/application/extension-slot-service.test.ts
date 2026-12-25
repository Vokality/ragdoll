import type { SlotActionRequest } from "@vokality/ragdoll-extensions/slots";
import type { SlotChangeEvent } from "../../shared/extensions";
import { describe, expect, it } from "bun:test";
import type { SerializedSlotState } from "@vokality/ragdoll-extensions";
import {
  ExtensionSlotService,
  type ExtensionSlotGateway,
} from "./extension-slot-service";

const initialState: SerializedSlotState = {
  badge: null,
  visible: true,
  panel: {
    type: "list",
    title: "Tasks",
    items: [
      {
        id: "task-1",
        label: "One",
        canClick: true,
        canToggle: false,
      },
    ],
  },
};

function createGateway(state: SerializedSlotState | null) {
  let listener: ((event: SlotChangeEvent) => void) | null = null;
  let selected: string | null = null;
  let selectionListener: ((slotId: string | null) => void) | null = null;
  let slotsListener: (() => void) | null = null;
  const actions: SlotActionRequest[] = [];
  const gateway: ExtensionSlotGateway = {
    getActiveExtensionCard: async () => selected,
    selectExtensionCard: async (slotId) => {
      selected = slotId;
      selectionListener?.(slotId);
      return { success: true };
    },
    onActiveExtensionCardChanged: (callback) => {
      selectionListener = callback;
      return () => {
        selectionListener = null;
      };
    },
    getExtensionSlots: async () => [
      {
        extensionId: "tasks",
        instanceId: "tasks-1",
        slotId: "tasks.main",
        label: "Tasks",
        icon: "checklist",
        priority: 10,
      },
    ],
    getSlotState: async () => state,
    onSlotStateChanged: (callback) => {
      listener = callback;
      return () => {
        listener = null;
      };
    },
    onExtensionSlotsChanged: (callback) => {
      slotsListener = callback;
      return () => {
        slotsListener = null;
      };
    },
    executeSlotAction: async (_slotId, request) => {
      actions.push(request);
      return { success: true };
    },
  };
  return {
    gateway,
    actions,
    getListener: () => listener,
    changeSlots: () => slotsListener?.(),
    getSelectionListener: () => selectionListener,
    selectFromAgent: (slotId: string | null) => {
      selected = slotId;
      selectionListener?.(slotId);
    },
  };
}

describe("ExtensionSlotService", () => {
  it("hydrates strict slot contracts and routes actions", async () => {
    const testGateway = createGateway(initialState);
    const service = new ExtensionSlotService(
      testGateway.gateway,
      () => undefined,
    );
    await service.start();

    const slot = service.getSnapshot()[0];
    expect(slot?.icon).toBe("checklist");
    const panel = slot?.state.getState().panel;
    expect(panel?.type).toBe("list");
    if (panel?.type !== "list") throw new Error("expected list panel");
    panel.items?.[0]?.onClick?.();
    await Promise.resolve();
    expect(testGateway.actions).toEqual([
      { actionType: "item-click", actionId: "task-1" },
    ]);

    service.stop();
    expect(testGateway.getListener()).toBeNull();
  });

  it("rejects a slot without state instead of fabricating defaults", async () => {
    const errors: unknown[] = [];
    const service = new ExtensionSlotService(
      createGateway(null).gateway,
      (error) => errors.push(error),
    );
    await service.start();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(Error);
    expect((errors[0] as Error).message).toBe(
      "Missing state for slot: tasks.main",
    );
  });

  it("hydrates grid cells and routes cell-click actions", async () => {
    const gridState: SerializedSlotState = {
      badge: null,
      visible: true,
      panel: {
        type: "grid",
        title: "Board",
        columns: 3,
        result: {
          title: "You win!",
          status: "success",
        },
        cells: [
          { id: "1-1", label: "", canClick: true },
          { id: "1-2", label: "X", canClick: false },
          {
            id: "1-3",
            label: "",
            disabled: true,
            canClick: true,
          },
        ],
      },
    };
    const testGateway = createGateway(gridState);
    const service = new ExtensionSlotService(
      testGateway.gateway,
      () => undefined,
    );
    await service.start();

    const slot = service.getSnapshot()[0];
    const panel = slot?.state.getState().panel;
    expect(panel?.type).toBe("grid");
    if (panel?.type !== "grid") throw new Error("expected grid panel");
    expect(panel.result).toEqual({ title: "You win!", status: "success" });
    panel.cells[0]?.onClick?.();
    await Promise.resolve();
    expect(testGateway.actions).toEqual([
      { actionType: "cell-click", actionId: "1-1" },
    ]);
    expect(panel.cells[1]?.onClick).toBeUndefined();
    expect(panel.cells[2]?.onClick).toBeUndefined();

    service.stop();
  });

  it("hydrates cards panels and routes answer-submit with payload", async () => {
    const cardsState: SerializedSlotState = {
      badge: null,
      visible: true,
      panel: {
        type: "cards",
        title: "Review",
        status: { label: "Studying", tone: "active" },
        progress: { current: 1, total: 1 },
        card: {
          id: "card-1",
          attemptId: "attempt-1",
          front: "hola",
          back: "hello",
          face: "front",
        },
        answerInput: {
          id: "attempt-1",
          placeholder: "Answer",
          maxLength: 100,
        },
        canSubmit: true,
      },
    };
    const testGateway = createGateway(cardsState);
    const service = new ExtensionSlotService(
      testGateway.gateway,
      () => undefined,
    );
    await service.start();

    const slot = service.getSnapshot()[0];
    const panel = slot?.state.getState().panel;
    expect(panel?.status).toEqual({ label: "Studying", tone: "active" });
    expect(panel?.type).toBe("cards");
    if (panel?.type !== "cards" || panel.card.face !== "front") {
      throw new Error("expected front cards panel");
    }
    expect(panel.onSubmitAnswer).toBeTypeOf("function");
    await panel.onSubmitAnswer?.("hello");
    await Promise.resolve();
    expect(testGateway.actions).toEqual([
      {
        actionType: "answer-submit",
        actionId: "attempt-1",
        payload: "hello",
      },
    ]);

    service.stop();
  });
});

it("keeps slot updates that arrive before initial state resolves", async () => {
  const testGateway = createGateway(initialState);
  const state = Promise.withResolvers<SerializedSlotState | null>();
  testGateway.gateway.getSlotState = () => state.promise;
  const errors: unknown[] = [];
  const service = new ExtensionSlotService(testGateway.gateway, (error) =>
    errors.push(error),
  );
  const started = service.start();
  await Promise.resolve();
  expect(() =>
    testGateway.getListener()?.({
      slotId: "tasks.main",
      extensionId: "tasks",
      instanceId: "tasks-1",
      state: { ...initialState, badge: 3 },
    }),
  ).not.toThrow();
  state.resolve(initialState);
  await started;
  expect(service.getSnapshot()[0]?.state.getState().badge).toBe(3);
  expect(errors).toEqual([]);
  service.stop();
});

it("retains a live store while another extension fails, recovers and unloads", async () => {
  const client = createGateway(initialState);
  const errors: unknown[] = [];
  const service = new ExtensionSlotService(client.gateway, (error) =>
    errors.push(error),
  );
  const [tasks] = await client.gateway.getExtensionSlots();
  if (!tasks) throw new Error("Expected tasks slot");
  const other = {
    ...tasks,
    slotId: "other",
    instanceId: "other-1",
    extensionId: "other",
  };
  client.gateway.getExtensionSlots = async () => [tasks, other];
  let reads = 0;
  client.gateway.getSlotState = async ({ slotId }) => {
    if (slotId === "other") throw new Error("Card unavailable");
    reads++;
    return initialState;
  };
  await service.start();
  expect(errors).toHaveLength(1);
  const [healthy] = service.getSnapshot();
  if (!healthy) throw new Error("Expected healthy slot");
  expect(service.getSnapshot().map((slot) => slot.id)).toEqual(["tasks.main"]);
  client.getListener()?.({ ...other, state: initialState });
  expect(service.getSnapshot()).toHaveLength(2);
  client.getListener()?.({ ...other, state: null });
  expect(service.getSnapshot()).toHaveLength(1);
  client.gateway.getExtensionSlots = async () => [tasks];
  const published = Promise.withResolvers<void>();
  service.subscribe(() => published.resolve());
  client.changeSlots();
  client.getListener()?.({ ...tasks, state: { ...initialState, badge: 4 } });
  await published.promise;
  expect(service.getSnapshot()[0]).toBe(healthy);
  expect(healthy.state.getState().badge).toBe(4);
  expect(reads).toBe(1);
  service.stop();
});

it("ignores stale slot events after a replacement and binds clicks to the new instance", async () => {
  const client = createGateway(initialState);
  const service = new ExtensionSlotService(client.gateway, (error) => {
    throw error;
  });
  const [original] = await client.gateway.getExtensionSlots();
  if (!original) throw new Error("Expected original slot");
  await service.start();
  const first = service.getSnapshot()[0]?.state;
  if (!first) throw new Error("Expected first store");
  const next = { ...original, instanceId: "tasks-2" };
  client.gateway.getExtensionSlots = async () => [next];
  const published = Promise.withResolvers<void>();
  service.subscribe(() => published.resolve());
  client.changeSlots();
  await published.promise;
  client.getListener()?.({
    ...original,
    state: { ...initialState, badge: 99 },
  });
  const current = service.getSnapshot()[0]?.state;
  if (!current) throw new Error("Expected current store");
  expect(current).not.toBe(first);
  expect(current.getState().badge).toBeNull();
  const targets: string[] = [];
  client.gateway.executeSlotAction = async ({ instanceId }) => {
    targets.push(instanceId);
    return { success: true };
  };
  for (const store of [first, current]) {
    const { panel } = store.getState();
    if (panel.type !== "list") throw new Error("Expected list");
    await panel.items?.[0]?.onClick?.();
  }
  expect(targets).toEqual(["tasks-1", "tasks-2"]);
  service.stop();
});

it("ignores a failed obsolete load after the service restarts", async () => {
  const testGateway = createGateway(initialState);
  const stale = Promise.withResolvers<SerializedSlotState | null>();
  const requested = Promise.withResolvers<void>();
  testGateway.gateway.getSlotState = () => {
    requested.resolve();
    return stale.promise;
  };
  const errors: unknown[] = [];
  const service = new ExtensionSlotService(testGateway.gateway, (error) =>
    errors.push(error),
  );
  const started = service.start();
  await requested.promise;
  service.stop();
  testGateway.gateway.getSlotState = async () => initialState;
  await service.start();
  stale.reject(new Error("obsolete"));
  await started;
  expect(errors).toEqual([]);
  expect(service.getSnapshot()).toHaveLength(1);
  expect(testGateway.getListener()).not.toBeNull();
  service.stop();
});

it("agent selections arriving during hydration survive stale snapshots and stop", async () => {
  const gateway = createGateway(initialState);
  const initial = Promise.withResolvers<string | null>();
  gateway.gateway.getActiveExtensionCard = () => initial.promise;
  const service = new ExtensionSlotService(gateway.gateway, (error) => {
    throw error;
  });
  const started = service.start();
  gateway.selectFromAgent("tasks.main");
  initial.resolve(null);
  await started;
  expect(service.getActiveCardSnapshot()).toBe("tasks.main");
  await service.selectCard(null);
  expect(service.getActiveCardSnapshot()).toBeNull();
  const late = gateway.getSelectionListener();
  service.stop();
  late?.("tasks.main");
  expect(service.getActiveCardSnapshot()).toBeNull();
  expect(gateway.getSelectionListener()).toBeNull();
});

it("restores document footer callbacks after IPC serialization", async () => {
  const state: SerializedSlotState = {
    visible: true,
    badge: 1,
    panel: {
      type: "document",
      title: "Weekend plan",
      body: "Saturday: market",
      actions: [{ id: "back", label: "All notes" }],
    },
  };
  const { gateway, actions } = createGateway(state);
  const service = new ExtensionSlotService(gateway, (error) => {
    throw error;
  });
  await service.start();
  const panel = service.getSnapshot()[0]?.state.getState().panel;
  expect(panel?.type).toBe("document");
  await panel?.actions?.[0]?.onClick();
  expect(actions).toEqual([{ actionType: "panel-action", actionId: "back" }]);
  service.stop();
});

it("restores canvas footer callbacks after IPC serialization", async () => {
  const state: SerializedSlotState = {
    visible: true,
    badge: null,
    panel: {
      type: "canvas",
      title: "Drawing",
      document: {
        title: "Drawing",
        width: 640,
        height: 400,
        background: "#fff",
        elements: [],
      },
      actions: [{ id: "undo", label: "Undo" }],
    },
  };
  const { gateway, actions } = createGateway(state);
  const service = new ExtensionSlotService(gateway, (error) => {
    throw error;
  });
  await service.start();
  const panel = service.getSnapshot()[0]?.state.getState().panel;
  expect(panel?.type).toBe("canvas");
  await panel?.actions?.[0]?.onClick();
  expect(actions).toEqual([{ actionType: "panel-action", actionId: "undo" }]);
  service.stop();
});

it("does not let a retiring instance teardown overwrite a replacement instance live update during reload", async () => {
  const client = createGateway(initialState);
  const service = new ExtensionSlotService(client.gateway, (error) => {
    throw error;
  });
  const [original] = await client.gateway.getExtensionSlots();
  if (!original) throw new Error("Expected original slot");
  await service.start();

  const replacement = { ...original, instanceId: "tasks-2" };
  const snapshot = Promise.withResolvers<SerializedSlotState | null>();
  client.gateway.getExtensionSlots = async () => [replacement];
  client.gateway.getSlotState = () => snapshot.promise;

  const published = Promise.withResolvers<void>();
  let snapshotResolved = false;
  service.subscribe(() => {
    if (snapshotResolved) published.resolve();
  });
  client.changeSlots();
  await Promise.resolve();
  await Promise.resolve();

  // New instance publishes live state, then retiring instance emits teardown null.
  client.getListener()?.({
    ...replacement,
    state: { ...initialState, badge: 7 },
  });
  client.getListener()?.({
    ...original,
    state: null,
  });

  snapshotResolved = true;
  snapshot.resolve(initialState);
  await published.promise;
  expect(service.getSnapshot()[0]?.state.getState().badge).toBe(7);
  service.stop();
});
