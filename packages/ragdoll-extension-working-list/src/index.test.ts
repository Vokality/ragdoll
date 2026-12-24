import { describe, expect, it } from "bun:test";
import { createRegistry } from "@vokality/ragdoll-extensions";
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import packageJson from "../package.json" with { type: "json" };
import { createExtension } from "./index.js";
import {
  createTestHost,
  failWrites,
} from "../../ragdoll-extensions/tests/test-host.js";

const REQUIRED_CAPABILITIES = [
  "storage",
  "logger",
  "conversationEvents",
] as const;

async function setup(initial?: unknown) {
  const { host, saved, published, onWrite } = createTestHost(
    REQUIRED_CAPABILITIES,
  );
  saved.set("state", initial);
  const registry = createRegistry({
    now: Date.now,
    onListenerError: () => undefined,
  });
  await registry.register(createExtension(), { host });
  return {
    registry,
    published,
    saved: () => saved.get("state"),
    onWrite,
  };
}

describe("Working list", () => {
  it("publishes its required host capabilities in package and runtime manifests", () => {
    const descriptor = createExtensionPackageDescriptor(
      parseExtensionPackageJson(JSON.stringify(packageJson)),
    );

    expect(descriptor?.requiredCapabilities).toEqual([
      ...REQUIRED_CAPABILITIES,
    ]);
    expect(createExtension().manifest.requiredCapabilities).toEqual([
      ...REQUIRED_CAPABILITIES,
    ]);
    expect(descriptor?.optionalCapabilities).toEqual([]);
    expect(createExtension().manifest.optionalCapabilities).toEqual([]);
    expect(descriptor?.capabilities).toEqual(["tools", "slots"]);
  });

  it("rejects corrupt stored state before exposing tools", async () => {
    const { host, saved, writes } = createTestHost(REQUIRED_CAPABILITIES);
    saved.set("state", {
      title: "Reply next",
      items: [
        { id: "same", label: "One" },
        { id: "same", label: "Two" },
      ],
      updatedAt: 1,
    });
    await expect(
      createExtension().activate(host, {
        instanceId: "working-list-test",
        createdAt: 0,
      }),
    ).rejects.toThrow("Working list item IDs must be unique");
    expect(writes()).toBe(0);
  });

  it("loads its initial state from required host storage", async () => {
    const { host, reads } = createTestHost(REQUIRED_CAPABILITIES);
    const loading = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await loading.register(createExtension(), { host });
    expect(reads).toEqual([{ extensionId: "working-list", key: "state" }]);
    await loading.destroy();
  });

  it("keeps in-memory state unchanged when storage rejects a write", async () => {
    const { registry, onWrite } = await setup();
    try {
      onWrite(failWrites());
      expect(
        (
          await registry.executeTool("working_list_set_items", {
            title: "Reply next",
            items: [{ id: "m1", label: "Q3 budget" }],
          })
        ).success,
      ).toBe(false);
      expect(
        (await registry.executeTool("working_list_get", {})).data,
      ).toMatchObject({ title: "To handle", items: [] });
    } finally {
      await registry.destroy();
    }
  });

  it("brings a cleared list back until the list changes", async () => {
    const { registry, saved, onWrite } = await setup();
    const card = () => {
      const panel = registry.getSlots()[0]?.slot.state.getState().panel;
      if (panel?.type !== "list") throw new Error("Expected the working list");
      return panel;
    };
    const fill = (label: string) =>
      registry.executeTool("working_list_set_items", {
        title: "Reply next",
        items: [{ id: "m1", label }],
      });
    try {
      await fill("Q3 budget");
      await card().actions?.[0]?.onClick();
      expect(card()).toMatchObject({
        items: [],
        status: { label: "Cleared “Reply next”" },
        actions: [{ label: "Undo" }],
      });

      // A failed save leaves the list cleared and Undo in place.
      onWrite(failWrites());
      await expect(
        Promise.resolve(card().actions?.[0]?.onClick()),
      ).rejects.toThrow("storage unavailable");
      onWrite();
      await card().actions?.[0]?.onClick();
      expect(card().items).toMatchObject([{ label: "Q3 budget" }]);
      expect(saved()).toMatchObject({ items: [{ label: "Q3 budget" }] });

      await card().actions?.[0]?.onClick();
      await fill("Travel plans");
      expect(card().actions).toMatchObject([{ label: "Clear" }]);
      await registry.executeTool("working_list_remove_item", { itemId: "m1" });
      expect(card().actions).toBeUndefined();
    } finally {
      await registry.destroy();
    }
  });

  it("rejects malformed arguments without writing", async () => {
    const { registry, saved } = await setup();
    try {
      for (const args of [
        { title: 42, items: [] },
        { title: "List", items: "nope" },
        {
          title: "List",
          items: [
            { id: "a", label: "One" },
            { id: "a", label: "Two" },
          ],
        },
        {},
      ]) {
        expect(
          (await registry.executeTool("working_list_set_items", args)).success,
        ).toBe(false);
      }
      expect(
        (await registry.executeTool("working_list_remove_item", {})).success,
      ).toBe(false);
      expect(saved()).toBeUndefined();
    } finally {
      await registry.destroy();
    }
  });

  it("fills the list slot and publishes list.item.selected on click", async () => {
    const { registry, published, saved } = await setup();
    try {
      const original = {
        id: "m1",
        label: "Q3 budget",
        sublabel: "Ava · 3 days",
        ref: "email-1",
      };
      expect(
        (
          await registry.executeTool("working_list_set_items", {
            title: "Reply next",
            items: [original],
          })
        ).success,
      ).toBe(true);
      original.label = "mutated";
      expect(
        (await registry.executeTool("working_list_get", {})).data,
      ).toMatchObject({
        title: "Reply next",
        items: [
          {
            id: "m1",
            label: "Q3 budget",
            sublabel: "Ava · 3 days",
            ref: "email-1",
          },
        ],
      });

      const slot = registry.getSlots()[0]?.slot;
      if (!slot) throw new Error("working list slot was not registered");
      expect(slot.id).toBe("working-list.main");
      const panel = slot.state.getState().panel;
      expect(panel.type).toBe("list");
      if (panel.type !== "list") throw new Error("expected list");
      expect(panel.title).toBe("Reply next");
      expect(panel.status?.label).toBe("1 item");
      expect(panel.items?.[0]?.label).toBe("Q3 budget");
      await panel.items?.[0]?.onClick?.();

      expect(published).toHaveLength(1);
      expect(published[0]).toMatchObject({
        type: "list.item.selected",
        turnPolicy: "start-turn",
        payload: {
          itemId: "m1",
          label: "Q3 budget",
          sublabel: "Ava · 3 days",
          ref: "email-1",
          title: "Reply next",
        },
      });
      expect(published[0]?.payload).not.toHaveProperty("selectionSeq");

      await panel.actions?.find((action) => action.id === "clear")?.onClick();
      const cleared = slot.state.getState().panel;
      expect(cleared.type).toBe("list");
      if (cleared.type !== "list") throw new Error("expected list");
      expect(cleared.title).toBe("To handle");
      expect(cleared.items).toEqual([]);
      expect(saved()).toMatchObject({ title: "To handle", items: [] });
      expect(cleared.status?.label).toBe("Cleared “Reply next”");
      await cleared.actions?.[0]?.onClick();
      expect(saved()).toMatchObject({
        title: "Reply next",
        items: [{ id: "m1", label: "Q3 budget" }],
      });
      expect(slot.state.getState().panel).toMatchObject({
        title: "Reply next",
        actions: [{ id: "clear" }],
      });
    } finally {
      await registry.destroy();
    }
  });

  it("ticks items off without removing them, in chat and on the card", async () => {
    // A list saved before items could be ticked off.
    const { registry, saved } = await setup({
      title: "Bread",
      items: [
        { id: "mix", label: "Mix" },
        { id: "bake", label: "Bake" },
      ],
      updatedAt: 1,
    });
    const card = () => {
      const slot = registry.getSlot("working-list.main")?.slot.state.getState();
      if (slot?.panel.type !== "list") throw new Error("expected list");
      return { badge: slot.badge, ...slot.panel };
    };
    try {
      expect(card()).toMatchObject({ badge: 2, status: { label: "2 items" } });
      await registry.executeTool("working_list_check_item", {
        itemId: "mix",
        done: true,
      });
      expect(card()).toMatchObject({
        badge: 1,
        status: { label: "1 of 2 done" },
        items: [{ checked: true }, { checked: false }],
      });
      await card().items?.[1]?.onToggle?.();
      expect(card()).toMatchObject({
        badge: null,
        status: { label: "2 of 2 done" },
      });
      await card().items?.[0]?.onToggle?.();
      expect(saved()).toMatchObject({
        items: [
          { id: "mix", done: false },
          { id: "bake", done: true },
        ],
      });
    } finally {
      await registry.destroy();
    }
  });

  it("does not persist a miss when removing an unknown item", async () => {
    const { registry, saved } = await setup();
    try {
      await registry.executeTool("working_list_set_items", {
        title: "Reply next",
        items: [{ id: "m1", label: "Q3 budget" }],
      });
      const before = saved();
      expect(
        (
          await registry.executeTool("working_list_remove_item", {
            itemId: "missing",
          })
        ).success,
      ).toBe(false);
      expect(saved()).toEqual(before);
    } finally {
      await registry.destroy();
    }
  });
});
