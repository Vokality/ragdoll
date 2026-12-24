import { describe, expect, it } from "bun:test";
import type { ConfigSchema } from "@vokality/ragdoll-extensions";
import {
  readableEncryption,
  unavailableEncryption,
} from "../test-support/readable-encryption.js";
import { ExtensionHostDataRepository } from "./extension-host-data-repository.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";

const schema: ConfigSchema = {
  clientId: { type: "string", label: "Client ID", required: true },
  clientSecret: {
    type: "string",
    label: "Client secret",
    required: true,
    secret: true,
  },
};

describe("ExtensionHostDataRepository", () => {
  it("keeps tokens and secret configuration out of plaintext storage", async () => {
    const storage = createInMemoryStorageRepository();
    const repository = new ExtensionHostDataRepository(
      storage,
      readableEncryption,
    );

    await repository.saveConfig("example", schema, {
      clientId: "public-client",
      clientSecret: "private-secret",
    });
    await repository.saveOAuthTokens("example", {
      accessToken: "access-token",
      refreshToken: "refresh-token",
    });

    const serialized = JSON.stringify(await storage.read());
    expect(serialized).toContain("public-client");
    expect(serialized).not.toContain("private-secret");
    expect(serialized).not.toContain("access-token");
    expect(serialized).not.toContain("refresh-token");
    expect(await repository.loadConfig("example", schema)).toEqual({
      clientId: "public-client",
      clientSecret: "private-secret",
    });
    expect(await repository.loadOAuthTokens("example")).toEqual({
      accessToken: "access-token",
      refreshToken: "refresh-token",
    });
  });

  it("fails closed when secure storage is unavailable", async () => {
    const repository = new ExtensionHostDataRepository(
      createInMemoryStorageRepository(),
      unavailableEncryption,
    );

    await expect(
      repository.saveOAuthTokens("example", { accessToken: "token" }),
    ).rejects.toThrow("Secure credential storage is unavailable");
    await expect(
      repository.saveConfig("example", schema, {
        clientId: "public-client",
        clientSecret: "secret",
      }),
    ).rejects.toThrow("Secure credential storage is unavailable");
  });
});
