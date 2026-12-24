import { createModelProviders } from "./provider-catalog.js";
import { describe, expect, it } from "bun:test";
import { storageSchema } from "../infrastructure/storage-repository.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import {
  readableEncryption,
  unavailableEncryption,
} from "../test-support/readable-encryption.js";
import { ApiKeyService } from "./api-key-service.js";
import { ProviderFailure } from "./provider-failure.js";

describe("ApiKeyService", () => {
  it("stores and retrieves only encrypted API keys", async () => {
    const storage = createInMemoryStorageRepository();
    const service = new ApiKeyService(
      storage,
      readableEncryption,
      createModelProviders(),
    );
    const key = "sk-12345678901234567890";

    expect(await service.setKey({ provider: "openai", key })).toEqual({
      success: true,
    });
    expect((await storage.read()).providerKeysEncrypted.openai).not.toContain(
      key,
    );
    expect(await service.getCredentials()).toEqual({ provider: "openai", key });
  });

  it("says what to do when the saved key can't be decrypted", async () => {
    const service = new ApiKeyService(
      createInMemoryStorageRepository(),
      {
        ...readableEncryption,
        decrypt: () =>
          Promise.reject(new Error("Error while decrypting the ciphertext")),
      },
      createModelProviders(),
    );
    await service.setKey({
      provider: "openai",
      key: "sk-12345678901234567890",
    });
    await expect(service.getCredentials()).rejects.toThrow(
      "Lumen can’t read your saved OpenAI key. Quit Lumen and open it again, and allow access if your computer asks. If that doesn’t help, enter the key again in Settings, under AI provider.",
    );
  });

  it("rejects storage when system encryption is unavailable", async () => {
    const service = new ApiKeyService(
      createInMemoryStorageRepository(),
      unavailableEncryption,
      createModelProviders(),
    );

    expect(
      await service.setKey({
        provider: "openai",
        key: "sk-12345678901234567890",
      }),
    ).toEqual({
      success: false,
      error: expect.stringContaining(
        "Secure credential storage is unavailable",
      ),
    });
  });
});

it("migrates the shipped OpenAI key and keeps provider credentials isolated across switches and removal", async () => {
  const openai = "sk-original-12345678901234567890";
  const grok = "xai-new-12345678901234567890";
  const storage = createInMemoryStorageRepository({
    apiKeyEncrypted: await readableEncryption.encrypt(openai),
    conversation: [
      { id: "kept-message", role: "user", content: "Keep this conversation" },
    ],
  });
  const service = new ApiKeyService(
    storage,
    readableEncryption,
    createModelProviders(),
  );
  expect(await service.getCredentials()).toEqual({
    provider: "openai",
    key: openai,
  });
  expect(await service.setKey({ provider: "grok", key: grok })).toEqual({
    success: true,
  });
  expect(await service.getCredentials()).toEqual({
    provider: "grok",
    key: grok,
  });
  const saved = await storage.read();
  expect(saved.conversation).toEqual([
    { id: "kept-message", role: "user", content: "Keep this conversation" },
  ]);
  expect(JSON.stringify(saved)).not.toContain(grok);
  expect(JSON.stringify(saved)).not.toContain(openai);
  expect(saved).not.toHaveProperty("apiKeyEncrypted");
  expect(await service.listProviders()).toMatchObject([
    { id: "openai", configured: true, selected: false },
    { id: "grok", configured: true, selected: true },
  ]);
  await service.selectProvider("openai");
  await service.clearKey("grok");
  expect(await service.getCredentials()).toEqual({
    provider: "openai",
    key: openai,
  });
  await expect(service.selectProvider("grok")).rejects.toThrow("No API key");
  expect((await storage.read()).modelProvider).toBe("openai");
  await service.clearKey();
  expect(await service.hasKey()).toBe(false);
  await expect(service.getCredentials()).rejects.toThrow("No API key");
});

it("does not resurrect a migrated key when the new provider map has a replacement", () => {
  const migrated = storageSchema.parse({
    apiKeyEncrypted: "old",
    providerKeysEncrypted: { openai: "new" },
  });
  expect(migrated.providerKeysEncrypted.openai).toBe("new");
  delete migrated.providerKeysEncrypted.openai;
  expect(
    storageSchema.parse(migrated).providerKeysEncrypted.openai,
  ).toBeUndefined();
});

it("validates keys with the selected provider and leaves configuration unchanged on failure", async () => {
  const providers = new Map(createModelProviders());
  const grok = providers.get("grok");
  if (!grok) throw new Error("Missing Grok adapter");
  const attempts: string[] = [];
  providers.set("grok", {
    ...grok,
    validateKey: async (key) => {
      attempts.push(key);
      throw new ProviderFailure("key", "Grok");
    },
  });
  const storage = createInMemoryStorageRepository();
  const service = new ApiKeyService(storage, readableEncryption, providers);
  const credential = {
    provider: "grok",
    key: "xai-invalid-12345678901234567890",
  } as const;
  expect(await service.validateKey(credential)).toEqual({
    valid: false,
    error: "Grok didn’t accept that key. Check that you copied all of it.",
  });
  expect(attempts).toEqual([credential.key]);
  expect(await service.hasKey()).toBe(false);
  expect((await storage.read()).modelProvider).toBe("openai");
});
