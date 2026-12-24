import { describe, expect, it } from "bun:test";
import {
  createExtension,
  serializeSlotState,
} from "@vokality/ragdoll-extensions";
import type { PanelConfig } from "@vokality/ragdoll-extensions/slots";
import { createSlotState } from "@vokality/ragdoll-extensions/slots";
import { describePanel, formatLiveContext } from "../domain/live-context.js";
import { createTestExtensionManager } from "../test-support/test-extension-manager.js";
import { ExtensionCardService } from "./extension-card-service.js";
import { LiveContextService } from "./live-context-service.js";

function describeState(panel: PanelConfig) {
  return JSON.stringify(
    describePanel(
      serializeSlotState({ badge: null, visible: true, panel }).panel,
    ),
  );
}

describe("live context", () => {
  it("describes the open card and extension state, read fresh each time", async () => {
    const manager = createTestExtensionManager();
    const errors: unknown[] = [];
    const slot = createSlotState(
      {
        badge: null,
        visible: true,
        panel: {
          type: "list",
          title: "Groceries",
          items: [
            { id: "1", label: "Oats", status: "active", onClick() {} },
            { id: "2", label: "Milk", checkable: true, checked: true },
          ],
        },
      },
      console.error,
    );
    let sorted = "aisle";
    await manager.initialize();
    await manager.getRegistry().register(
      createExtension({
        id: "shopping",
        name: "Shopping",
        version: "1.0.0",
        requiredCapabilities: [],
        slots: [
          {
            id: "shopping.main",
            label: "Shopping",
            icon: "checklist",
            priority: 1,
            state: slot,
          },
        ],
        stateChannels: [
          {
            id: "shopping:state",
            description: "Shopping list order",
            getState: () => ({ sorted }),
            subscribe: () => () => {},
          },
          {
            id: "shopping:broken",
            getState: () => {
              throw new Error("not ready");
            },
            subscribe: () => () => {},
          },
          {
            id: "shopping:large",
            getState: () => "x".repeat(10_000),
            subscribe: () => () => {},
          },
          {
            id: "shopping:nothing",
            getState: () => undefined,
            subscribe: () => () => {},
          },
        ],
      }),
      { host: { capabilities: new Set() } },
    );
    const cards = new ExtensionCardService(manager, () => {});
    const apps = {
      getContexts: () => [{ label: "App: Map", json: '{"zoom":3}' }],
    };
    const live = new LiveContextService(manager, cards, apps, {
      debug() {},
      info() {},
      warn() {},
      error: (...details) => errors.push(details),
    });
    expect(await live.describe()).not.toContain("Groceries");
    cards.select("shopping.main");
    sorted = "name";
    const lines = (await live.describe()).split("\n");
    expect(lines[0]).toBe(
      '"Open card: Shopping": {"title":"Groceries","items":[{"label":"Oats","status":"active"},{"label":"Milk","checked":true}]}',
    );
    expect(lines[1]).toBe('"App: Map": {"zoom":3}');
    expect(lines[2]).toBe('"Shopping list order": {"sorted":"name"}');
    expect(lines[3]).toEndWith("… (shortened)");
    expect(lines[3]?.length).toBeLessThan(2_100);
    expect(lines).toHaveLength(4);
    expect(errors).toHaveLength(2); // One for each read so far.
    cards.select(null);
    expect(await live.describe()).not.toContain("Groceries");
    await manager.destroy();
  });

  it("stops at the overall limit and says how much is missing", () => {
    const lines = formatLiveContext(
      Array.from({ length: 10 }, (_, index) => ({
        label: `Source ${index}`,
        json: JSON.stringify("x".repeat(1_900)),
      })),
    ).split("\n");
    expect(lines).toHaveLength(5);
    expect(lines[3]).toStartWith('"Source 3"');
    expect(lines[4]).toBe("(6 more not included)");
  });

  it("keeps a flash card answer from the model until the user reveals it", () => {
    const card = { id: "c", attemptId: "a", front: "hola", back: "hello" };
    const progress = { current: 1, total: 2 };
    const hidden = describeState({
      type: "cards",
      title: "Spanish",
      progress,
      card: { ...card, face: "front" },
      answerInput: { id: "a" },
    });
    expect(hidden).toContain("hola");
    expect(hidden).not.toContain("hello");
    expect(
      describeState({
        type: "cards",
        title: "Spanish",
        progress,
        card: { ...card, face: "back" },
        result: { title: "Correct", status: "success" },
        actions: [],
      }),
    ).toContain("hello");
  });
});
