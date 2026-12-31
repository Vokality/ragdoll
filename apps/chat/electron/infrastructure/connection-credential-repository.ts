import { z } from "zod";
import {
  stdioCommandSchema,
  stdioEnvironmentSchema,
} from "../../shared/connections.js";
import {
  OAuthTokensSchema,
  OAuthClientInformationSchema,
  OAuthMetadataSchema,
  OpenIdProviderDiscoveryMetadataSchema,
  OAuthProtectedResourceMetadataSchema,
} from "@modelcontextprotocol/core";
import type { EncryptionService } from "./encryption-service.js";
import type { StorageRepository } from "./storage-repository.js";

export const connectionCredentialsSchema = z.strictObject({
  bearerToken: z.string().optional(),
  stdio: z
    .strictObject({
      launch: stdioCommandSchema.strict(),
      env: stdioEnvironmentSchema.optional(),
      approved: z.boolean(),
    })
    .optional(),
  oauth: z
    .object({
      redirectUri: z.string().url(),
      client: OAuthClientInformationSchema.optional(),
      tokens: OAuthTokensSchema.optional(),
      expiresAt: z.number().optional(),
      discovery: z
        .object({
          authorizationServerUrl: z.string(),
          resourceMetadataUrl: z.string().optional(),
          resourceMetadata: OAuthProtectedResourceMetadataSchema.optional(),
          authorizationServerMetadata: z
            .union([OAuthMetadataSchema, OpenIdProviderDiscoveryMetadataSchema])
            .optional(),
        })
        .optional(),
    })
    .optional(),
});
export type ConnectionCredentials = z.infer<typeof connectionCredentialsSchema>;

export class ConnectionCredentialRepository {
  private readonly storage: StorageRepository;
  private readonly encryption: EncryptionService;

  constructor(storage: StorageRepository, encryption: EncryptionService) {
    this.storage = storage;
    this.encryption = encryption;
  }
  async load(id: string): Promise<ConnectionCredentials> {
    const encrypted = (await this.storage.read()).connectionCredentials[id];
    if (!encrypted) return {};
    return connectionCredentialsSchema.parse(
      JSON.parse(await this.encryption.decrypt(encrypted)),
    );
  }
  async save(
    id: string,
    credentials: ConnectionCredentials,
    signal?: AbortSignal,
  ): Promise<void> {
    const encrypted = await this.seal(credentials);
    await this.storage.update((draft) => {
      signal?.throwIfAborted();
      if (!draft.connections.some((connection) => connection.id === id))
        throw new Error("Connection no longer exists");
      draft.connectionCredentials[id] = encrypted;
    });
  }
  /** Prepare encryption before an atomic configuration-and-credential transaction. */
  seal(credentials: ConnectionCredentials): Promise<string> {
    return this.encryption.encrypt(
      JSON.stringify(connectionCredentialsSchema.parse(credentials)),
    );
  }
  async clear(id: string): Promise<void> {
    await this.storage.update((draft) => {
      delete draft.connectionCredentials[id];
    });
  }
}
