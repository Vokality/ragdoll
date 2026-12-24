import { expect, it } from "bun:test";
import {
  createEncryptionService,
  SecureStorageUnavailableError,
} from "./encryption-service.js";

/** Electron's storage, which starts each result with how it was encrypted. */
const storage = (prefix: string) => ({
  encryptStringAsync: async (value: string) => Buffer.from(prefix + value),
  decryptStringAsync: async (encrypted: Buffer) => ({
    result: encrypted.toString().slice(prefix.length),
    shouldReEncrypt: false,
  }),
});

it("reads back what it encrypted", async () => {
  for (const [prefix, platform] of [
    ["v10", "darwin"],
    ["v10", "win32"],
    ["v11", "linux"],
  ] as const) {
    const service = createEncryptionService(storage(prefix), platform);
    const encrypted = await service.encrypt("clé 🔑");
    expect(encrypted).toBe(Buffer.from(`${prefix}clé 🔑`).toString("base64"));
    expect(await service.decrypt(encrypted)).toBe("clé 🔑");
  }
});

it("refuses to store a secret without a keyring, or when access to it is refused", async () => {
  const refused = {
    ...storage("v10"),
    encryptStringAsync: () =>
      Promise.reject(new Error("Error while encrypting the text")),
  };
  for (const service of [
    createEncryptionService(storage("v10"), "linux"),
    createEncryptionService(refused, "darwin"),
  ])
    await expect(service.encrypt("secret")).rejects.toThrow(
      SecureStorageUnavailableError,
    );
});
