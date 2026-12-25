import { createOperationQueue } from "@vokality/ragdoll-extensions";
import { configValuesSchema } from "../../shared/extensions.js";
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

const extensionHostDataSchema = z.strictObject({
  configValues: configValuesSchema.optional(),
  configSecretsEncrypted: z.string().optional(),
  oauthTokensEncrypted: z.string().optional(),
});

const storageHotSchema = z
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
  })
  .transform(({ apiKeyEncrypted, ...data }) => ({
    ...data,
    providerKeysEncrypted: {
      ...(apiKeyEncrypted ? { openai: apiKeyEncrypted } : {}),
      ...data.providerKeysEncrypted,
    },
  }));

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

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const child of Object.values(value)) {
    deepFreeze(child);
  }
  return value;
}

export function createStorageRepository(
  userDataPath: string,
): RecoverableStorageRepository {
  const storageFile = join(userDataPath, "chat-storage.json");
  const { enqueue } = createOperationQueue();
  // This process is the only writer, so the file is read once.
  let current: StorageData | undefined;
  // Already-validated frozen conversation entries mapped to their canonical JSON.
  const entryJson = new WeakMap<object, string>();

  const cacheEntry = <T extends StorageData["conversation"][number]>(
    entry: T,
  ): T => {
    const frozen = deepFreeze(entry);
    if (!entryJson.has(frozen)) {
      entryJson.set(frozen, JSON.stringify(frozen));
    }
    return frozen;
  };

  const freezeState = (data: StorageData): StorageData => {
    const conversation = data.conversation.map((entry) => cacheEntry(entry));
    return deepFreeze({ ...data, conversation });
  };

  const serializeState = (data: StorageData): string => {
    const { conversation, ...hot } = data;
    const hotJson = JSON.stringify(hot);
    const entries = conversation.map((entry) => {
      const cached = entryJson.get(entry);
      if (cached !== undefined) return cached;
      const serialized = JSON.stringify(entry);
      entryJson.set(entry, serialized);
      return serialized;
    });
    const conversationJson = `[${entries.join(",")}]`;
    return `${hotJson.slice(0, -1)},"conversation":${conversationJson}}`;
  };

  const load = async (): Promise<{ data: StorageData; migrated: boolean }> => {
    try {
      const stored: unknown = JSON.parse(await readFile(storageFile, "utf8"));
      const parsed = storageSchema.parse(stored);
      const data = freezeState(parsed);
      return {
        data,
        migrated: JSON.stringify(stored) !== serializeState(data),
      };
    } catch (error) {
      if (isMissingFile(error))
        return {
          data: freezeState(storageSchema.parse({})),
          migrated: false,
        };
      throw new UnreadableStorageError(
        `Could not read ${storageFile}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  };

  const readSnapshot = async (): Promise<StorageData> => {
    if (current) return current;
    const { data, migrated } = await load();
    current = data;
    // Persist schema migrations once, so legacy message IDs survive later reads and restarts.
    // A full disk must not make good data look damaged: the next change saves it too.
    if (migrated) await persist(data).catch(() => undefined);
    return current;
  };

  const persist = async (data: StorageData): Promise<void> => {
    await writePrivateFile(storageFile, serializeState(data));
    current = data;
  };

  const read = (): Promise<StorageSnapshot> =>
    enqueue(async () => readSnapshot());

  const update = (
    mutator: (draft: StorageData) => void,
  ): Promise<StorageSnapshot> => {
    return enqueue(async () => {
      const snapshot = await readSnapshot();
      const { conversation: currentConversation, ...currentHot } = snapshot;
      const draft: StorageData = {
        ...structuredClone(currentHot),
        conversation: [...currentConversation],
      };
      mutator(draft);
      const { conversation: nextRawConversation, ...nextHotRaw } = draft;
      if (!Array.isArray(nextRawConversation)) {
        throw new Error("Storage conversation must be an array");
      }
      const validatedHot = storageHotSchema.parse(nextHotRaw);
      // Validate only newly added or replaced conversation entries.
      const validatedConversation = nextRawConversation.map((entry) =>
        entry && typeof entry === "object" && entryJson.has(entry)
          ? entry
          : cacheEntry(conversationEntrySchema.parse(entry)),
      );
      const next = deepFreeze({
        ...validatedHot,
        conversation: validatedConversation,
      });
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
