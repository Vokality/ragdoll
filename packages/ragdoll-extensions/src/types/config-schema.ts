/**
 * Extension Configuration Schema Types
 *
 * Uses Zod for runtime validation and type inference.
 * Extensions can declare their configuration requirements in package.json
 * or programmatically using Zod schemas.
 */

import { z } from "zod";
import { formatDate, localDateSchema, localTimeSchema } from "../schedule.js";

// =============================================================================
// JSON Config Schema (for package.json declarations)
// =============================================================================

export type ConfigField =
  | {
      type: "string";
      label: string;
      description?: string;
      required?: boolean;
      default?: string;
      secret?: boolean;
      placeholder?: string;
      minLength?: number;
      maxLength?: number;
    }
  | {
      type: "number";
      label: string;
      description?: string;
      required?: boolean;
      default?: number;
      secret?: boolean;
      placeholder?: string;
      min?: number;
      max?: number;
      step?: number;
    }
  | {
      type: "boolean";
      label: string;
      description?: string;
      required?: boolean;
      default?: boolean;
    }
  | {
      type: "select";
      label: string;
      description?: string;
      required?: boolean;
      default?: string;
      options: Array<{
        value: string;
        label: string;
      }>;
    }
  | {
      type: "date";
      label: string;
      description?: string;
      required?: boolean;
      default?: string;
      min?: string;
      max?: string;
    }
  | {
      type: "time";
      label: string;
      description?: string;
      required?: boolean;
      default?: string;
    };

/**
 * JSON-serializable config field definition (for package.json)
 * This is parsed and converted to a Zod schema at runtime.
 */
export const ConfigFieldSchema: z.ZodType<ConfigField> = z.discriminatedUnion(
  "type",
  [
    z.object({
      type: z.literal("string"),
      label: z.string(),
      description: z.string().optional(),
      required: z.boolean().optional(),
      default: z.string().optional(),
      secret: z.boolean().optional(),
      placeholder: z.string().optional(),
      minLength: z.number().optional(),
      maxLength: z.number().optional(),
    }),
    z.object({
      type: z.literal("number"),
      label: z.string(),
      description: z.string().optional(),
      required: z.boolean().optional(),
      default: z.number().optional(),
      secret: z.boolean().optional(),
      placeholder: z.string().optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().optional(),
    }),
    z.object({
      type: z.literal("boolean"),
      label: z.string(),
      description: z.string().optional(),
      required: z.boolean().optional(),
      default: z.boolean().optional(),
    }),
    z.object({
      type: z.literal("select"),
      label: z.string(),
      description: z.string().optional(),
      required: z.boolean().optional(),
      default: z.string().optional(),
      options: z.array(
        z.object({
          value: z.string(),
          label: z.string(),
        }),
      ),
    }),
    /** A calendar day, such as 2027-01-08. */
    z.object({
      type: z.literal("date"),
      label: z.string(),
      description: z.string().optional(),
      required: z.boolean().optional(),
      default: localDateSchema.optional(),
      min: localDateSchema.optional(),
      max: localDateSchema.optional(),
    }),
    /** A time on the device's clock, such as 15:00. */
    z.object({
      type: z.literal("time"),
      label: z.string(),
      description: z.string().optional(),
      required: z.boolean().optional(),
      default: localTimeSchema.optional(),
    }),
  ],
);

/**
 * Configuration schema - map of field names to field definitions
 */
export type ConfigSchema = Record<string, ConfigField>;
export const ConfigSchemaSchema: z.ZodType<ConfigSchema> = z.record(
  z.string(),
  ConfigFieldSchema,
);

// =============================================================================
// OAuth Configuration Types
// =============================================================================

/**
 * OAuth provider configuration schema
 */
const secureOAuthEndpointSchema = z
  .string()
  .url()
  .refine((value) => new URL(value).protocol === "https:", {
    message: "OAuth endpoints must use HTTPS",
  });

export interface OAuthConfig {
  /** Provider identifier (used in redirect URL) */
  provider: string;
  /** OAuth authorization endpoint URL */
  authorizationUrl: string;
  /** OAuth token exchange endpoint URL */
  tokenUrl: string;
  /** OAuth scopes to request */
  scopes: string[];
  /** Configuration field containing the public OAuth client ID */
  clientIdConfigKey: string;
  /** Fixed loopback callback port when required by the provider */
  callbackPort?: number;
  /** Native extension OAuth always uses PKCE */
  pkce: true;
  /** Additional authorization parameters */
  additionalAuthParams?: Record<string, string>;
  /** Additional token request parameters */
  additionalTokenParams?: Record<string, string>;
}

export const OAuthConfigSchema: z.ZodType<OAuthConfig> = z.strictObject({
  /** Provider identifier (used in redirect URL) */
  provider: z.string(),
  /** OAuth authorization endpoint URL */
  authorizationUrl: secureOAuthEndpointSchema,
  /** OAuth token exchange endpoint URL */
  tokenUrl: secureOAuthEndpointSchema,
  /** OAuth scopes to request */
  scopes: z
    .array(z.string().min(1))
    .min(1)
    .refine((values) => new Set(values).size === values.length, {
      message: "OAuth scopes must not contain duplicates",
    }),
  /** Configuration field containing the public OAuth client ID */
  clientIdConfigKey: z.string().min(1),
  /** Fixed loopback callback port when required by the provider */
  callbackPort: z.number().int().min(1024).max(65535).optional(),
  /** Native extension OAuth always uses PKCE */
  pkce: z.literal(true),
  /** Additional authorization parameters */
  additionalAuthParams: z.record(z.string(), z.string()).optional(),
  /** Additional token request parameters */
  additionalTokenParams: z.record(z.string(), z.string()).optional(),
});

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  tokenType?: string;
}

/**
 * OAuth tokens schema
 */
export const OAuthTokensSchema: z.ZodType<OAuthTokens> = z.object({
  accessToken: z.string(),
  refreshToken: z.string().optional(),
  expiresAt: z.number().optional(),
  scope: z.string().optional(),
  tokenType: z.string().optional(),
});

export type OAuthConnectionStatus =
  "disconnected" | "connecting" | "connected" | "error" | "expired";

/**
 * OAuth connection status
 */
export const OAuthConnectionStatusSchema: z.ZodType<OAuthConnectionStatus> =
  z.enum(["disconnected", "connecting", "connected", "error", "expired"]);

export interface OAuthState {
  status: OAuthConnectionStatus;
  isAuthenticated: boolean;
  error?: string;
  expiresAt?: number;
}

/**
 * OAuth state schema
 */
export const OAuthStateSchema: z.ZodType<OAuthState> = z.object({
  status: OAuthConnectionStatusSchema,
  isAuthenticated: z.boolean(),
  error: z.string().optional(),
  expiresAt: z.number().optional(),
});

// =============================================================================
// Host OAuth Capability Types
// =============================================================================

/**
 * OAuth capability provided by the host environment to extensions
 */
export interface HostOAuthCapability {
  /** Get the current OAuth state */
  getState(): OAuthState;

  /** Subscribe to OAuth state changes */
  subscribe(listener: (state: OAuthState) => void): () => void;

  /** Start the OAuth authorization flow */
  startFlow(): Promise<string>;

  /** Get the current access token (refreshes if needed) */
  getAccessToken(): Promise<string | null>;

  /** Disconnect / logout - clears stored tokens */
  disconnect(): Promise<void>;

  /** Check if currently authenticated with valid tokens */
  isAuthenticated(): boolean;
}

// =============================================================================
// Config Values Types
// =============================================================================

/**
 * Resolved configuration values
 */
export type ConfigValues = Record<string, string | number | boolean>;

/**
 * Configuration status for an extension
 */
export interface ExtensionConfigStatus {
  /** Whether all required config fields have values */
  isConfigured: boolean;
  /** List of missing required fields */
  missingFields: string[];
  /** Current config values (secrets redacted) */
  values: Record<string, unknown>;
}

// =============================================================================
// Zod Schema Builders
// =============================================================================

/** The rules for one present value. Messages are written for the user. */
export function configFieldToZod(
  field: ConfigField,
): z.ZodType<string | number | boolean> {
  switch (field.type) {
    case "string": {
      let text = z.string("Enter text");
      if (field.minLength !== undefined)
        text = text.min(
          field.minLength,
          `Use at least ${field.minLength} characters`,
        );
      if (field.maxLength !== undefined)
        text = text.max(
          field.maxLength,
          `Use at most ${field.maxLength} characters`,
        );
      return text;
    }
    case "number": {
      let number = z.number("Enter a number");
      if (field.min !== undefined)
        number = number.min(field.min, `Enter ${field.min} or more`);
      if (field.max !== undefined)
        number = number.max(field.max, `Enter ${field.max} or less`);
      return number;
    }
    case "boolean":
      return z.boolean("Choose yes or no");
    case "select":
      return z
        .string("Choose an option")
        .refine(
          (value) => field.options.some((option) => option.value === value),
          "Choose an option",
        );
    case "date": {
      const { min, max } = field;
      let date: z.ZodType<string> = localDateSchema;
      if (min !== undefined)
        date = date.refine(
          (value) => value >= min,
          `Choose ${formatDate(min)} or later`,
        );
      if (max !== undefined)
        date = date.refine(
          (value) => value <= max,
          `Choose ${formatDate(max)} or earlier`,
        );
      return date;
    }
    case "time":
      return localTimeSchema;
  }
}

/**
 * Convert a JSON config schema to a Zod schema for runtime validation.
 */
export function configSchemaToZod(
  schema: ConfigSchema,
): z.ZodObject<Record<string, z.ZodType>> {
  const shape: Record<string, z.ZodType> = {};

  for (const [key, field] of Object.entries(schema)) {
    let fieldSchema: z.ZodType = configFieldToZod(field);

    // Handle optional/required and defaults
    if (field.default !== undefined) {
      fieldSchema = fieldSchema.default(field.default);
    }
    if (!field.required) {
      fieldSchema = fieldSchema.optional();
    }

    shape[key] = fieldSchema;
  }

  return z.object(shape);
}

function isConfigPrimitive(value: unknown): value is string | number | boolean {
  return (
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    typeof value === "boolean"
  );
}

/**
 * Validate config values against a config schema.
 * Returns { success: true, data } or { success: false, error }.
 */
export function validateConfigValues(
  schema: ConfigSchema,
  values: Record<string, unknown>,
): { success: true; data: ConfigValues } | { success: false; error: string } {
  const zodSchema = configSchemaToZod(schema);
  const result = zodSchema.safeParse(values);

  if (result.success) {
    const data: ConfigValues = {};
    for (const [key, value] of Object.entries(result.data)) {
      if (isConfigPrimitive(value)) {
        data[key] = value;
      }
    }
    return { success: true, data };
  }

  // Format Zod errors into a readable message
  const issues = result.error.issues ?? [];
  const errors = issues.map((e) => {
    const path = e.path.map(String).join(".");
    return `${path}: ${e.message}`;
  });
  return { success: false, error: errors.join("; ") };
}

/**
 * Get missing required fields from a config schema.
 */
export function getMissingRequiredFields(
  schema: ConfigSchema,
  values: Record<string, unknown>,
): string[] {
  const missing: string[] = [];

  for (const [key, field] of Object.entries(schema)) {
    if (field.required) {
      const value = values[key];
      if (value === undefined || value === null || value === "") {
        missing.push(key);
      }
    }
  }

  return missing;
}

/**
 * Apply defaults from a config schema to values.
 */
export function applyConfigDefaults(
  schema: ConfigSchema,
  values: Record<string, unknown>,
): ConfigValues {
  const result: ConfigValues = {};

  for (const [key, field] of Object.entries(schema)) {
    const raw = values[key];
    if (isConfigPrimitive(raw)) {
      result[key] = raw;
    } else if (
      field.default !== undefined &&
      isConfigPrimitive(field.default)
    ) {
      result[key] = field.default;
    }
  }

  return result;
}

// Re-export z for extensions that want to use Zod directly
export { z };
