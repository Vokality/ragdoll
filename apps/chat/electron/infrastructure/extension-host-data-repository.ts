import {
  OAuthTokensSchema,
  type ConfigSchema,
  type ConfigValues,
  type OAuthTokens,
} from "@vokality/ragdoll-extensions";
import { configValuesSchema } from "../../shared/extensions.js";
import type { EncryptionService } from "./encryption-service.js";
import type { StorageRepository } from "./storage-repository.js";

export interface ExtensionHostDataStore {
  loadConfig(
    extensionId: string,
    schema: ConfigSchema,
  ): Promise<ConfigValues | null>;
  saveConfig(
    extensionId: string,
    schema: ConfigSchema,
    values: ConfigValues,
  ): Promise<void>;
  loadOAuthTokens(extensionId: string): Promise<OAuthTokens | null>;
  saveOAuthTokens(extensionId: string, tokens: OAuthTokens): Promise<void>;
  clearOAuthTokens(extensionId: string): Promise<void>;
}

export class ExtensionHostDataRepository implements ExtensionHostDataStore {
  private readonly storage: StorageRepository;
  private readonly encryption: EncryptionService;

  constructor(storage: StorageRepository, encryption: EncryptionService) {
    this.storage = storage;
    this.encryption = encryption;
  }

  async loadConfig(
    extensionId: string,
    schema: ConfigSchema,
  ): Promise<ConfigValues | null> {
    const stored = (await this.storage.read()).extensionHost[extensionId];
    if (!stored?.configValues && !stored?.configSecretsEncrypted) return null;

    const publicValues = configValuesSchema.parse(stored.configValues ?? {});
    for (const key of Object.keys(publicValues)) {
      if (isSecretField(schema[key])) {
        throw new Error(
          `Secret configuration '${key}' for '${extensionId}' is stored in plaintext`,
        );
      }
    }

    const secretValues = stored.configSecretsEncrypted
      ? configValuesSchema.parse(
          JSON.parse(
            await this.encryption.decrypt(stored.configSecretsEncrypted),
          ),
        )
      : {};
    for (const key of Object.keys(secretValues)) {
      if (!isSecretField(schema[key])) {
        throw new Error(
          `Non-secret configuration '${key}' for '${extensionId}' is stored as a secret`,
        );
      }
    }
    return { ...publicValues, ...secretValues };
  }

  async saveConfig(
    extensionId: string,
    schema: ConfigSchema,
    values: ConfigValues,
  ): Promise<void> {
    const publicValues: ConfigValues = {};
    const secretValues: ConfigValues = {};
    for (const [key, value] of Object.entries(values)) {
      (isSecretField(schema[key]) ? secretValues : publicValues)[key] = value;
    }

    const encryptedSecrets =
      Object.keys(secretValues).length > 0
        ? await this.encryption.encrypt(JSON.stringify(secretValues))
        : undefined;
    await this.storage.update((draft) => {
      const extensionHost = draft.extensionHost;
      extensionHost[extensionId] = {
        ...extensionHost[extensionId],
        configValues: publicValues,
        configSecretsEncrypted: encryptedSecrets,
      };
    });
  }

  async loadOAuthTokens(extensionId: string): Promise<OAuthTokens | null> {
    const encrypted = (await this.storage.read()).extensionHost[extensionId]
      ?.oauthTokensEncrypted;
    if (!encrypted) return null;
    return OAuthTokensSchema.parse(
      JSON.parse(await this.encryption.decrypt(encrypted)),
    );
  }

  async saveOAuthTokens(
    extensionId: string,
    tokens: OAuthTokens,
  ): Promise<void> {
    const encrypted = await this.encryption.encrypt(
      JSON.stringify(OAuthTokensSchema.parse(tokens)),
    );
    await this.storage.update((draft) => {
      const extensionHost = draft.extensionHost;
      extensionHost[extensionId] = {
        ...extensionHost[extensionId],
        oauthTokensEncrypted: encrypted,
      };
    });
  }

  async clearOAuthTokens(extensionId: string): Promise<void> {
    await this.storage.update((draft) => {
      const data = draft.extensionHost[extensionId];
      if (data) delete data.oauthTokensEncrypted;
    });
  }
}

function isSecretField(field: ConfigSchema[string] | undefined): boolean {
  return Boolean(field && "secret" in field && field.secret);
}
