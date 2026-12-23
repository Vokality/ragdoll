import { DEFAULT_CHARACTER_SETTINGS } from "../../shared/character.js";
import { describe, expect, it } from "bun:test";
import {
  mkdtemp,
  readdir,
  readFile,
  writeFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const root = await mkdtemp(join(tmpdir(), "lumen-message-migration-"));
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
    expect(
      storageSchema.parse(
        JSON.parse(await readFile(repository.filePath, "utf8")),
      ).conversation,
    ).toEqual(first.conversation);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("serializes direct writes and updates and reads their committed result", async () => {
  const root = await mkdtemp(join(tmpdir(), "lumen-storage-test-"));
  try {
    const repository = createStorageRepository(root);
    const initial = storageSchema.parse({});
    const write = repository.write(initial);
    initial.settings.theme = "robot";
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
    await Promise.all([write, ...updates]);
    expect(snapshot.settings.theme).toBe("default");
    expect(snapshot.conversation).toHaveLength(20);
    expect(await readdir(root)).toEqual(["chat-storage.json"]);
    if (process.platform !== "win32")
      expect((await stat(repository.filePath)).mode & 0o777).toBe(0o600);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("a failed mutation preserves storage and does not poison later writes", async () => {
  const root = await mkdtemp(join(tmpdir(), "lumen-storage-test-"));
  try {
    const repository = createStorageRepository(root);
    await repository.write(storageSchema.parse({}));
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
    await rm(root, { recursive: true, force: true });
  }
});

it("migrates original notes into working memory and persists both tiers across restarts", async () => {
  const root = await mkdtemp(join(tmpdir(), "lumen-memory-migration-"));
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
    await createStorageRepository(root).write(migrated);
    expect((await createStorageRepository(root).read()).profile).toEqual(
      migrated.profile,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
