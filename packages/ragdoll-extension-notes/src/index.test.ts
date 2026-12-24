import { describe, expect, it } from "bun:test";
import { createRegistry } from "@vokality/ragdoll-extensions";
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import packageJson from "../package.json" with { type: "json" };
import { createExtension } from "./index.js";
import { MAX_NOTES } from "./notes-state.js";
import {
  createTestHost,
  failWrites,
} from "../../ragdoll-extensions/tests/test-host.js";

const REQUIRED_CAPABILITIES = ["storage", "logger"] as const;

async function setup(initial?: unknown) {
  const { host, saved, onWrite } = createTestHost(REQUIRED_CAPABILITIES);
  saved.set("state", initial);
  const registry = createRegistry({
    now: Date.now,
    onListenerError: () => undefined,
  });
  await registry.register(createExtension(), { host });
  return {
    registry,
    saved: () => saved.get("state"),
    onWrite,
  };
}

describe("Notes", () => {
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
    expect(descriptor?.capabilities).toEqual([
      "tools",
      "slots",
      "views",
      "references",
    ]);
  });

  it("rejects corrupt stored state before exposing tools", async () => {
    const { host, saved, writes } = createTestHost(REQUIRED_CAPABILITIES);
    const note = { id: "same", createdAt: 1, updatedAt: 1 };
    saved.set("state", {
      notes: [
        { ...note, title: "One", body: "First" },
        { ...note, title: "Two", body: "Second" },
      ],
    });
    await expect(
      createExtension().activate(host, {
        instanceId: "notes-test",
        createdAt: 0,
      }),
    ).rejects.toThrow("Note IDs must be unique");
    expect(writes()).toBe(0);
  });

  it("loads its initial state from required host storage", async () => {
    const { host, reads } = createTestHost(REQUIRED_CAPABILITIES);
    const loading = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });
    await loading.register(createExtension(), { host });
    expect(reads).toEqual([{ extensionId: "notes", key: "state" }]);
    await loading.destroy();
  });

  it("keeps in-memory state unchanged when storage rejects a write", async () => {
    const { registry, onWrite } = await setup();
    try {
      onWrite(failWrites());
      expect(
        (
          await registry.executeTool("notes_write", {
            title: "Weekend plan",
            body: "Saturday: market",
          })
        ).success,
      ).toBe(false);
      expect((await registry.executeTool("notes_list", {})).data).toEqual({
        selectedNoteId: null,
        notes: [],
      });
    } finally {
      await registry.destroy();
    }
  });

  it("rejects malformed arguments without writing", async () => {
    const { registry, saved } = await setup();
    try {
      for (const args of [
        { title: 42, body: "Hello" },
        { title: "Note", body: "" },
        { noteId: "missing" },
        {},
      ]) {
        expect((await registry.executeTool("notes_write", args)).success).toBe(
          false,
        );
      }
      expect((await registry.executeTool("notes_get", {})).success).toBe(false);
      expect(saved()).toBeUndefined();
    } finally {
      await registry.destroy();
    }
  });

  it("writes a note onto the document slot and returns to the list on back", async () => {
    const { registry, saved } = await setup();
    try {
      const original = {
        id: "weekend",
        title: "Weekend plan",
        body: "Saturday: market\nSunday: rest",
      };
      const written = await registry.executeTool("notes_write", original);
      expect(written.success).toBe(true);
      original.body = "mutated";
      expect(written.data).toMatchObject({
        id: "weekend",
        title: "Weekend plan",
        excerpt: "Saturday: market Sunday: rest",
      });
      expect(written.data).not.toHaveProperty("body");

      const slot = registry.getSlots()[0]?.slot;
      if (!slot) throw new Error("notes slot was not registered");
      expect(slot.id).toBe("notes.main");
      const document = slot.state.getState().panel;
      expect(document.type).toBe("document");
      if (document.type !== "document") throw new Error("expected document");
      expect(document.title).toBe("Weekend plan");
      expect(document.body).toBe("Saturday: market\nSunday: rest");
      expect(document.status?.label).toBe("1 note");
      const storedAfterWrite = saved();
      expect(storedAfterWrite).toMatchObject({
        notes: [
          {
            id: "weekend",
            title: "Weekend plan",
            body: "Saturday: market\nSunday: rest",
          },
        ],
      });
      expect(storedAfterWrite).not.toHaveProperty("selectedNoteId");

      await document.actions?.find((action) => action.id === "back")?.onClick();
      const list = slot.state.getState().panel;
      expect(list.type).toBe("list");
      if (list.type !== "list") throw new Error("expected list");
      expect(list.items?.[0]?.label).toBe("Weekend plan");
      expect(list.items?.[0]?.sublabel).toBe("Saturday: market Sunday: rest");
      expect(saved()).toEqual(storedAfterWrite);
      await list.items?.[0]?.onClick?.();
      expect(slot.state.getState().panel.type).toBe("document");

      expect(
        (await registry.executeTool("notes_get", { noteId: "weekend" })).data,
      ).toMatchObject({
        id: "weekend",
        body: "Saturday: market\nSunday: rest",
      });

      await slot.state
        .getState()
        .panel.actions?.find((action) => action.id === "delete:weekend")
        ?.onClick();
      const cleared = slot.state.getState().panel;
      expect(cleared.type).toBe("list");
      if (cleared.type !== "list") throw new Error("expected list");
      expect(cleared.items).toEqual([]);
      expect(saved()).toEqual({ notes: [] });
      await cleared.actions?.find((a) => a.id === "restore:weekend")?.onClick();
      expect(saved()).toEqual(storedAfterWrite);
      expect(slot.state.getState().panel).toMatchObject({
        type: "document",
        title: "Weekend plan",
      });
    } finally {
      await registry.destroy();
    }
  });

  it("ignores a stored selectedNoteId and starts on the list", async () => {
    const { registry } = await setup({
      notes: [
        {
          id: "weekend",
          title: "Weekend plan",
          body: "Saturday: market",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      selectedNoteId: "gone",
    });
    try {
      const slot = registry.getSlots()[0]?.slot;
      if (!slot) throw new Error("notes slot was not registered");
      const panel = slot.state.getState().panel;
      expect(panel.type).toBe("list");
      if (panel.type !== "list") throw new Error("expected list");
      expect(panel.items?.[0]?.label).toBe("Weekend plan");
    } finally {
      await registry.destroy();
    }
  });

  it("does not persist a miss when deleting an unknown note", async () => {
    const { registry, saved } = await setup();
    try {
      await registry.executeTool("notes_write", {
        id: "weekend",
        title: "Weekend plan",
        body: "Saturday: market",
      });
      const before = saved();
      expect(
        (
          await registry.executeTool("notes_delete", {
            noteId: "missing",
          })
        ).success,
      ).toBe(false);
      expect(saved()).toEqual(before);
    } finally {
      await registry.destroy();
    }
  });

  it("rejects a new note when the collection is full", async () => {
    const { registry } = await setup();
    try {
      for (let index = 0; index < MAX_NOTES; index += 1) {
        const result = await registry.executeTool("notes_write", {
          id: `note-${index}`,
          title: `Note ${index}`,
          body: "Body",
        });
        expect(result.success).toBe(true);
      }
      expect(
        (
          await registry.executeTool("notes_write", {
            title: "Overflow",
            body: "Too many",
          })
        ).success,
      ).toBe(false);
      const listed = await registry.executeTool("notes_list", {});
      const data = listed.data;
      if (
        !data ||
        typeof data !== "object" ||
        !("notes" in data) ||
        !Array.isArray(data.notes)
      ) {
        throw new Error("expected notes list");
      }
      expect(data.notes).toHaveLength(MAX_NOTES);
    } finally {
      await registry.destroy();
    }
  });
});

it("shows a live note in the conversation and offers notes as references", async () => {
  const { registry } = await setup();
  const write = (id: string, title: string, body: string) =>
    registry.executeTool("notes_write", { id, title, body });
  await write("trip", "Trip plan", "Pack a coat.");
  await write("food", "Groceries", "Oats for the trip");
  const { view } = await registry.executeTool("notes_open", { noteId: "trip" });
  expect(view).toEqual({ id: "note", params: { noteId: "trip" } });
  const definition = registry.getView("notes", "note")?.view;
  const store = await definition?.open(view?.params ?? null);
  let changes = 0;
  store?.subscribe(() => changes++);
  expect(store?.getState().panel).toMatchObject({
    title: "Trip plan",
    body: "Pack a coat.",
  });
  await write("trip", "Trip plan", "Pack a coat and boots.");
  expect(changes).toBeGreaterThan(0);
  expect(store?.getState().panel).toMatchObject({
    body: "Pack a coat and boots.",
  });

  const [{ provider } = { provider: undefined }] =
    registry.getReferenceProviders();
  const signal = new AbortController().signal;
  expect(
    (await provider?.search("trip", signal))?.map(({ title }) => title),
  ).toEqual(["Trip plan", "Groceries"]);
  expect(await provider?.read("trip", signal)).toEqual({
    title: "Trip plan",
    text: "Note ID: trip\n\nPack a coat and boots.",
  });

  expect(registry.getToolOwner("notes_delete")?.effect).toBe("destructive");
  expect(
    await registry.getToolConfirmation("notes_delete", { noteId: "trip" }),
  ).toBe("Delete the note “Trip plan”?");
  await registry.executeTool("notes_delete", { noteId: "trip" });
  expect(store?.getState().panel).toMatchObject({
    title: "Trip plan",
    body: "This note was deleted.",
  });
  expect(await definition?.open({ noteId: "trip" })).toBeNull();
  expect(await provider?.read("trip", signal)).toBeNull();
  await registry.destroy();
});
