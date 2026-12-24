import {
  SecureStorageUnavailableError,
  type EncryptionService,
} from "../infrastructure/encryption-service.js";

/** Hides a secret from a plain search, and nothing more. */
export const readableEncryption: EncryptionService = {
  encrypt: async (value) => Buffer.from(value).toString("base64"),
  decrypt: async (encrypted) => Buffer.from(encrypted, "base64").toString(),
};

export const unavailableEncryption: EncryptionService = {
  encrypt: () => Promise.reject(new SecureStorageUnavailableError()),
  decrypt: () => Promise.reject(new SecureStorageUnavailableError()),
};
