import { modelProviderIdSchema } from "../../shared/model-provider.js";
import { connectionRecordSchema } from "../../shared/connections.js";
import { userProfileSchema } from "../../shared/profile.js";
import {
  CHARACTER_THEME_IDS,
  CHARACTER_VARIANT_IDS,
  DEFAULT_CHARACTER_SETTINGS,
} from "../../shared/character.js";
import { readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { ATTACHMENTS_FOLDER } from "./attachment-repository.js";
import { writePrivateFile } from "./write-private-file.js";
import { z } from "zod";
import {
  conversationEntrySchema,
  pendingAgentTurnSchema,
} from "../domain/conversation.js";
import { scheduledActionSchema } from "../domain/scheduled-action.js";

const configValuesSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean()]),
);

const extensionHostDataSchema = z.strictObject({
  configValues: configValuesSchema.optional(),
  configSecretsEncrypted: z.string().optional(),
  oauthTokensEncrypted: z.string().optional(),
});

export const storageSchema = z
  .strictObject({
    apiKeyEncrypted: z.string().optional(),
    modelProvider: modelProviderIdSchema.default("openai"),
    providerKeysEncrypted: z
      .partialRecord(modelProviderIdSchema, z.string())
      .default({}),
    settings: z
      .strictObject({
        theme: z
          .enum(CHARACTER_THEME_IDS)
          .default(DEFAULT_CHARACTER_SETTINGS.theme),
        variant: z
          .enum(CHARACTER_VARIANT_IDS)
          .default(DEFAULT_CHARACTER_SETTINGS.variant),
        disabledExtensions: z.array(z.string()).default([]),
      })
      .prefault({}),
    profile: userProfileSchema.prefault({}),
    experience: z
      .strictObject({
        introduced: z.boolean().default(false),
        firstSuccess: z
          .strictObject({ toolName: z.string(), occurredAt: z.number() })
          .nullable()
          .default(null),
        lastFocusCheckInAt: z.number().default(0),
      })
      .prefault({}),
    pendingAgentTurns: z.array(pendingAgentTurnSchema).default([]),
    scheduledActions: z.array(scheduledActionSchema).default([]),
    connections: z.array(connectionRecordSchema).default([]),
    connectionCredentials: z.record(z.uuid(), z.string()).default({}),
    extensionHost: z.record(z.string(), extensionHostDataSchema).default({}),
    // Last, as `changeStorage` returns it. Otherwise each start would save the file again.
    conversation: z.array(conversationEntrySchema).default([]),
  })
  .transform(({ apiKeyEncrypted, ...data }) => ({
    ...data,
    providerKeysEncrypted: {
      ...(apiKeyEncrypted ? { openai: apiKeyEncrypted } : {}),
      ...data.providerKeysEncrypted,
    },
  }));

export type StorageData = z.infer<typeof storageSchema>;
export type StorageInput = z.input<typeof storageSchema>;

/** Shared between callers and deeply frozen. Change saved data with `update`. */
export type StorageSnapshot = {
  readonly [Key in keyof StorageData]: Readonly<StorageData[Key]>;
};

export interface StorageRepository {
  readonly filePath: string;
  read(): Promise<StorageSnapshot>;
  update(mutator: (draft: StorageData) => void): Promise<StorageSnapshot>;
}

/** The saved file exists, but Lumen cannot use what is in it. */
export class UnreadableStorageError extends Error {
  override readonly name = "UnreadableStorageError";
}

export interface RecoverableStorageRepository extends StorageRepository {
  /** Starts empty. The unreadable file and its attachments stay under new names. */
  setAside(): Promise<void>;
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, "code") === "ENOENT";
}

/** Everything inside these is frozen too, so nobody needs to look again. */
const frozen = new WeakSet<object>();

export function freezeSnapshot<T>(value: T): T {
  if (value === null || typeof value !== "object" || frozen.has(value))
    return value;
  frozen.add(value);
  Object.freeze(value);
  for (const nested of Object.values(value)) freezeSnapshot(nested);
  return value;
}

/**
 * Applies one change. Only what it touches is copied and checked again: a chat
 * can hold thousands of entries, and most changes add one.
 */
export function changeStorage(
  { conversation: saved, ...settings }: StorageSnapshot,
  mutator: (draft: StorageData) => void,
): StorageData {
  const draft: StorageData = {
    ...storageSchema.parse(structuredClone(settings)),
    conversation: [...saved],
  };
  mutator(draft);
  const { conversation, ...changed } = draft;
  const unchanged = new Set(saved);
  return freezeSnapshot({
    ...storageSchema.parse(changed),
    conversation: conversation.map((entry) =>
      unchanged.has(entry)
        ? entry
        : conversationEntrySchema.parse(structuredClone(entry)),
    ),
  });
}

export function createStorageRepository(
  userDataPath: string,
): RecoverableStorageRepository {
  const storageFile = join(userDataPath, "chat-storage.json");
  let updateQueue = Promise.resolve();
  // This process is the only writer, so the file is read once.
  let current: StorageData | undefined;

  const load = async (): Promise<{ data: StorageData; migrated: boolean }> => {
    try {
      const stored: unknown = JSON.parse(await readFile(storageFile, "utf8"));
      const data = storageSchema.parse(stored);
      return {
        data,
        migrated: JSON.stringify(stored) !== JSON.stringify(data),
      };
    } catch (error) {
      if (isMissingFile(error))
        return { data: storageSchema.parse({}), migrated: false };
      throw new UnreadableStorageError(
        `Could not read ${storageFile}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  };

  const readSnapshot = async (): Promise<StorageData> => {
    if (current) return current;
    const { data, migrated } = await load();
    current = freezeSnapshot(data);
    // Persist schema migrations once, so legacy message IDs survive later reads and restarts.
    // A full disk must not make good data look damaged: the next change saves it too.
    if (migrated) await persist(data).catch(() => undefined);
    return current;
  };

  const persist = async (data: StorageData): Promise<void> => {
    await writePrivateFile(storageFile, JSON.stringify(data));
    current = freezeSnapshot(data);
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const operation = updateQueue.then(task);
    updateQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  };
  const read = (): Promise<StorageData> => enqueue(readSnapshot);

  const update = (
    mutator: (draft: StorageData) => void,
  ): Promise<StorageData> => {
    return enqueue(async () => {
      const next = changeStorage(await readSnapshot(), mutator);
      await persist(next);
      return next;
    });
  };

  const setAside = async (): Promise<void> => {
    const at = Date.now();
    const attachments = join(userDataPath, ATTACHMENTS_FOLDER);
    // The attachments go first. Next to an empty chat they count as unused, and
    // Lumen deletes unused ones.
    await rename(attachments, `${attachments}.unreadable-${at}`).catch(
      (error: unknown) => {
        if (!isMissingFile(error)) throw error;
      },
    );
    await rename(
      storageFile,
      join(userDataPath, `chat-storage.unreadable-${at}.json`),
    );
    current = undefined;
  };

  return {
    filePath: storageFile,
    read,
    update,
    setAside: () => enqueue(setAside),
  };
}
