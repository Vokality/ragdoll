import { DEFAULT_CHARACTER_SETTINGS } from "../../shared/character.js";
import { $ } from "bun";
import { describe, expect, it } from "bun:test";
import { readFile, stat, writeFile } from "node:fs/promises";
import {
  listDirectory,
  makeTemporaryDirectory,
  removeDirectory,
} from "../test-support/temporary-directory.js";
import { replaceEntry } from "../domain/conversation.js";
import {
  createStorageRepository,
  storageSchema,
} from "./storage-repository.js";

describe("storageSchema", () => {
  it("accepts all five saved character keys and rejects unknown selections", () => {
    for (const variant of [
      "human",
      "einstein",
      "woman",
      "robot",
      "red-panda",
    ] as const) {
      expect(
        storageSchema.parse({ settings: { variant } }).settings.variant,
      ).toBe(variant);
    }
    expect(
      storageSchema.safeParse({ settings: { variant: "missing" } }).success,
    ).toBe(false);
  });

  it("normalizes persisted data into the complete application state", () => {
    expect(storageSchema.parse({})).toEqual({
      modelProvider: "openai",
      providerKeysEncrypted: {},
      settings: {
        ...DEFAULT_CHARACTER_SETTINGS,
        disabledExtensions: [],
      },
      profile: {
        name: null,
        nameDeclined: false,
        notes: [],
        longTermSummary: null,
        checkInsEnabled: true,
        revision: 0,
      },
      experience: {
        introduced: false,
        firstSuccess: null,
        lastFocusCheckInAt: 0,
      },
      conversation: [],
      pendingAgentTurns: [],
      scheduledActions: [],
      connections: [],
      connectionCredentials: {},
      extensionHost: {},
    });
  });
});

it("persists distinct IDs for legacy messages before publishing a migrated snapshot", async () => {
  const root = await makeTemporaryDirectory("lumen-message-migration");
  try {
    const repository = createStorageRepository(root);
    await writeFile(
      repository.filePath,
      JSON.stringify({
        conversation: [
          { role: "user", content: "Repeat" },
          { role: "user", content: "Repeat" },
          { id: "existing-message", role: "assistant", content: "Saved reply" },
        ],
      }),
    );
    const [first, concurrent] = await Promise.all([
      repository.read(),
      repository.read(),
    ]);
    const ids = first.conversation.map((message) => message.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[2]).toBe("existing-message");
    expect(concurrent.conversation).toEqual(first.conversation);
    expect((await createStorageRepository(root).read()).conversation).toEqual(
      first.conversation,
    );
    expect(first.conversation).toEqual(
      storageSchema.parse(
        JSON.parse(await readFile(repository.filePath, "utf8")),
      ).conversation,
    );
  } finally {
    await removeDirectory(root);
  }
});

it("reads saved data from an older version when nothing can be written", async () => {
  const root = await makeTemporaryDirectory("lumen-storage-full");
  try {
    const repository = createStorageRepository(root);
    await Bun.write(repository.filePath, '{"conversation":[]}');
    await $`chmod 500 ${root}`;
    expect(await repository.read()).toEqual(storageSchema.parse({}));
    await expect(
      repository.update((draft) => {
        draft.settings.theme = "robot";
      }),
    ).rejects.toThrow();
    await $`chmod 700 ${root}`;
    await repository.update((draft) => {
      draft.settings.theme = "robot";
    });
    expect((await createStorageRepository(root).read()).settings.theme).toBe(
      "robot",
    );
    expect(await listDirectory(root)).toEqual(["chat-storage.json"]);
  } finally {
    await $`chmod 700 ${root}`;
    await removeDirectory(root);
  }
});

it("applies updates in order and reads their committed result", async () => {
  const root = await makeTemporaryDirectory("lumen-storage-test");
  try {
    const repository = createStorageRepository(root);
    const updates = Array.from({ length: 20 }, (_, index) =>
      repository.update((draft) => {
        draft.conversation.push({
          id: `message-${index}`,
          role: "user",
          content: String(index),
        });
      }),
    );
    const snapshot = await repository.read();
    await Promise.all(updates);
    expect(snapshot.conversation.map(({ id }) => id)).toEqual(
      Array.from({ length: 20 }, (_, index) => `message-${index}`),
    );
    expect(await listDirectory(root)).toEqual(["chat-storage.json"]);
    if (process.platform !== "win32")
      expect((await stat(repository.filePath)).mode & 0o777).toBe(0o600);
  } finally {
    await removeDirectory(root);
  }
});

it("validates updated entries and writes canonical complete state", async () => {
  const root = await makeTemporaryDirectory("lumen-storage-entries");
  try {
    const repository = createStorageRepository(root);
    await repository.update((draft) => {
      for (const id of ["one", "two", "three"])
        draft.conversation.push({ id, role: "user", content: `“${id}”\n` });
    });
    const after = await repository.update((draft) => {
      const two = draft.conversation[1];
      if (!two) throw new Error("Missing entry");
      replaceEntry(draft.conversation, two, { ...two, id: "changed" });
      draft.settings.theme = "robot";
    });
    expect(after.conversation.map(({ id }) => id)).toEqual([
      "one",
      "changed",
      "three",
    ]);
    await expect(
      repository.update((draft) => {
        const one = draft.conversation[0];
        if (!one) throw new Error("Missing entry");
        replaceEntry(draft.conversation, one, { ...one, id: "" });
      }),
    ).rejects.toThrow();
    const text = await Bun.file(repository.filePath).text();
    expect(text).toBe(JSON.stringify(after));
    expect(await createStorageRepository(root).read()).toEqual(after);
    expect(await Bun.file(repository.filePath).text()).toBe(text);
  } finally {
    await removeDirectory(root);
  }
});

it("isolates returned snapshots from stored state", async () => {
  const root = await makeTemporaryDirectory("lumen-isolated-snapshot");
  try {
    const repository = createStorageRepository(root);
    const written = await repository.update((draft) => {
      draft.conversation.push({
        id: "one",
        role: "user",
        content: "one",
        references: [
          { title: "Original", label: "Notes", icon: "list", text: "body" },
        ],
      });
    });
    expect(() => {
      (written.settings as { theme: string }).theme = "robot";
    }).toThrow(TypeError);
    const firstEntry = written.conversation[0];
    if (
      firstEntry &&
      "references" in firstEntry &&
      firstEntry.references?.[0]
    ) {
      const ref = firstEntry.references[0];
      expect(() => {
        (ref as { title: string }).title = "Mutated";
      }).toThrow(TypeError);
    }
    const fresh = await repository.read();
    expect(fresh.settings.theme).toBe("default");
    const freshEntry = fresh.conversation[0];
    expect(
      freshEntry && "references" in freshEntry
        ? freshEntry.references?.[0]?.title
        : undefined,
    ).toBe("Original");
  } finally {
    await removeDirectory(root);
  }
});

it("a failed mutation preserves storage and does not poison later writes", async () => {
  const root = await makeTemporaryDirectory("lumen-storage-test");
  try {
    const repository = createStorageRepository(root);
    await expect(
      repository.update((draft) => {
        draft.settings.theme = "robot";
        throw new Error("failed mutation");
      }),
    ).rejects.toThrow("failed mutation");
    expect((await repository.read()).settings.theme).toBe("default");
    await repository.update((draft) => {
      draft.settings.variant = "einstein";
    });
    expect((await repository.read()).settings.variant).toBe("einstein");
  } finally {
    await removeDirectory(root);
  }
});

it("migrates original notes into working memory and persists both tiers across restarts", async () => {
  const root = await makeTemporaryDirectory("lumen-memory-migration");
  try {
    const id = crypto.randomUUID();
    const migrated = storageSchema.parse({
      profile: { notes: [{ id, text: "Prefers mornings" }] },
    });
    expect(migrated.profile.notes[0]).toEqual({
      id,
      text: "Prefers mornings",
      tier: "working",
      createdAt: 0,
      lastUsedAt: 0,
    });
    migrated.profile.notes.push({
      id: crypto.randomUUID(),
      text: "Birthday May 3",
      tier: "long_term",
      createdAt: 42,
      lastUsedAt: 43,
    });
    migrated.profile.longTermSummary = "A birthday is saved.";
    await createStorageRepository(root).update((draft) => {
      draft.profile = migrated.profile;
    });
    expect((await createStorageRepository(root).read()).profile).toEqual(
      migrated.profile,
    );
  } finally {
    await removeDirectory(root);
  }
});
