import type { SafeStorage } from "electron";

/** Makes secrets readable only by this user on this computer. */
export interface EncryptionService {
  /** Rejects with `SecureStorageUnavailableError` instead of storing it unsafely. */
  encrypt(value: string): Promise<string>;
  decrypt(encrypted: string): Promise<string>;
}

export class SecureStorageUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "Secure credential storage is unavailable on this system. If your computer asked for access, quit Lumen, open it again and allow access.",
      options,
    );
  }
}

/** Marks what Linux encrypts without a keyring, with a password anyone can look up. */
const KNOWN_PASSWORD_PREFIX = "v10";

export function createEncryptionService(
  storage: Pick<SafeStorage, "encryptStringAsync" | "decryptStringAsync">,
  platform: NodeJS.Platform = process.platform,
): EncryptionService {
  return {
    async encrypt(value) {
      // Electron finds out that access was refused only when it encrypts.
      const encrypted = await storage
        .encryptStringAsync(value)
        .catch((cause: unknown) => {
          throw new SecureStorageUnavailableError({ cause });
        });
      const prefix = encrypted.toString(
        "latin1",
        0,
        KNOWN_PASSWORD_PREFIX.length,
      );
      if (platform === "linux" && prefix === KNOWN_PASSWORD_PREFIX)
        throw new SecureStorageUnavailableError();
      return encrypted.toString("base64");
    },
    async decrypt(encrypted) {
      const { result } = await storage.decryptStringAsync(
        Buffer.from(encrypted, "base64"),
      );
      return result;
    },
  };
}
