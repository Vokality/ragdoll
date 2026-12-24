/**
 * Core types for the Ragdoll extension system.
 */

import type {
  ExtensionHostCapability,
  ExtensionHostEnvironment,
  HostIpcBridge,
  HostLoggerCapability,
  HostScheduleOptions,
  HostSchedulerCapability,
  HostSchedulerPriority,
  HostStorageCapability,
  HostTimersCapability,
  HostConfigCapability,
  HostConversationEventsCapability,
  ConversationEventInput,
  EventTurnPolicy,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  PublishedConversationEvent,
  NotificationCallback,
  NotificationRequest,
} from "./types/host-environment.js";
import type { ExtensionSlot, PanelProgress, SlotStateStore } from "./slots.js";
import type { ConfigValues } from "./types/config-schema.js";
import type { ToolInputRequest } from "./form.js";
import type { PresetIconName } from "./preset-icon.js";

// =============================================================================
// Tool Definition Types (OpenAI-compatible)
// =============================================================================

/**
 * JSON Schema for tool parameters
 */
export interface ToolParameterSchema {
  type: "object";
  properties: Record<string, ToolPropertySchema>;
  required?: string[];
  additionalProperties?: boolean | ToolPropertySchema;
}

interface ToolSchemaMetadata {
  description?: string;
  default?: unknown;
}

interface ToolValueSchema extends ToolSchemaMetadata {
  type:
    "string" | "number" | "integer" | "boolean" | "array" | "object" | "null";
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  items?: ToolPropertySchema;
  properties?: Record<string, ToolPropertySchema>;
  required?: string[];
  additionalProperties?: boolean | ToolPropertySchema;
  anyOf?: never;
  minItems?: number;
  maxItems?: number;
}

interface ToolUnionSchema extends ToolSchemaMetadata {
  anyOf: ToolPropertySchema[];
  type?: never;
}

/** Describe either a typed value or a union whose branches own their types. */
export type ToolPropertySchema = ToolValueSchema | ToolUnionSchema;

/**
 * Tool function definition (OpenAI format)
 */
export interface ToolFunctionDefinition {
  name: string;
  description: string;
  parameters: ToolParameterSchema;
}

/**
 * Complete tool definition (OpenAI format)
 */
export interface ToolDefinition {
  type: "function";
  function: ToolFunctionDefinition;
}

// =============================================================================
// Tool Execution Types
// =============================================================================

/**
 * Result of validating tool arguments
 */
export interface ValidationResult {
  valid: boolean;
  error?: string;
  /** Whether an agent may correct the arguments and try the tool again. */
  retryable?: boolean;
}

/** Places one of the extension's registered views in the conversation. */
export interface ToolResultView {
  /** ID of a view this extension contributes. */
  id: string;
  /** Saved with the conversation and passed back to `open` after a restart. */
  params: JsonValue;
}

/** A tool that finished, successfully or not. */
export interface ToolCompletion {
  success: boolean;
  data?: unknown;
  error?: string;
  /** Whether an agent should correct the call and retry this tool. */
  retryable?: boolean;
  view?: ToolResultView;
  inputRequired?: undefined;
}

/**
 * A tool that needs an answer from the user before it can finish. The host
 * saves the question and calls the handler again with `context.input`.
 */
export interface ToolInputRequired {
  success: false;
  inputRequired: ToolInputRequest;
  data?: undefined;
  error?: undefined;
  retryable?: undefined;
  view?: undefined;
}

/**
 * Result of executing a tool
 */
export type ToolResult = ToolCompletion | ToolInputRequired;

/** The user's answer to the question this tool asked on its previous call. */
export interface ToolInputAnswer {
  values: ConfigValues;
  /** The request's `state`, unchanged. */
  state?: JsonValue;
}

/**
 * What a tool does to data the user cares about. Hosts ask for approval before
 * a destructive tool runs. An undeclared tool is treated as a write.
 */
export type ToolEffect = "read" | "write" | "destructive";

/**
 * Handler function for executing a tool
 */
export type ToolHandler<TArgs = Record<string, unknown>> = (
  args: TArgs,
  context: ToolExecutionContext,
) => Promise<ToolResult> | ToolResult;

/** A host may run an extension elsewhere, where every answer arrives later. */
type Awaitable<T> = T | Promise<T>;

/**
 * Optional validator for tool arguments
 */
export type ToolValidator<TArgs = Record<string, unknown>> = (
  args: TArgs,
) => Awaitable<ValidationResult>;

/**
 * Context passed to tool handlers during execution
 */
export interface ToolExecutionContext {
  /** ID of the extension that owns this tool */
  extensionId: string;
  /** Aborts when the user stops the reply. Pass it to requests and long work. */
  signal: AbortSignal;
  /** Show how far along this call is. */
  reportProgress(progress: PanelProgress): void;
  /** Present when the call resumes after the user answered its question. */
  input?: ToolInputAnswer;
  /** Optional metadata from the caller */
  metadata?: Record<string, unknown>;
}

/** Caller-supplied parts of a tool execution. */
export type ToolCallOptions = Partial<
  Omit<ToolExecutionContext, "extensionId">
>;

// =============================================================================
// Extension Types
// =============================================================================

/**
 * A single tool provided by an extension
 */
export interface ExtensionTool<TArgs = Record<string, unknown>> {
  /** Static foreground description. Omit for the owner default, false for silent tools. */
  activity?: false | { label: string; slotId?: string };
  effect?: ToolEffect;
  /** The question a host shows before running a destructive call. */
  confirmation?: (args: TArgs) => Awaitable<string>;
  /** Tool definition in OpenAI format */
  definition: ToolDefinition;
  /** Handler function to execute the tool */
  handler: ToolHandler<TArgs>;
  /** Optional argument validator */
  validate?: ToolValidator<TArgs>;
}

/**
 * Context provided to extensions during initialization
 */
export interface ExtensionContext {
  /** Unique instance ID for this extension registration */
  instanceId: string;
  /** Timestamp when this instance was created */
  createdAt: number;
}

/**
 * Metadata describing an extension.
 */
export interface ExtensionManifest {
  /** Unique identifier */
  id: string;
  /** Human-readable name */
  name: string;
  /** Semantic version */
  version: string;
  /** Optional description */
  description?: string;
  /** Capabilities that must be provided by the host environment */
  requiredCapabilities: ReadonlyArray<ExtensionHostCapability>;
  /** Capabilities used when available without preventing activation */
  optionalCapabilities: ReadonlyArray<ExtensionHostCapability>;
}

/**
 * Supported capability types tracked by the registry.
 */
export type ExtensionCapabilityType =
  "tool" | "service" | "stateChannel" | "slot" | "view" | "reference";

/**
 * Context exposed to service handlers.
 */
export interface ExtensionServiceContext {
  extensionId: string;
  host: ExtensionHostEnvironment;
  metadata?: Record<string, unknown>;
}

/**
 * Handler signature for extension services.
 */
export type ExtensionServiceHandler<TPayload = unknown, TResult = unknown> = (
  payload: TPayload,
  context: ExtensionServiceContext,
) => Promise<TResult> | TResult;

/**
 * Service definition exposed by an extension.
 */
export interface ExtensionServiceDefinition<
  TPayload = unknown,
  TResult = unknown,
> {
  name: string;
  description?: string;
  inputSchema?: ToolParameterSchema;
  handler: ExtensionServiceHandler<TPayload, TResult>;
}

/**
 * State channel definition exposed by an extension.
 */
export interface ExtensionStateChannel<TState = unknown> {
  id: string;
  description?: string;
  getState(): Awaitable<TState>;
  subscribe(listener: (state: TState) => void): () => void;
}

/**
 * A panel that tool results can place in the conversation.
 *
 * The host saves only the view ID and parameters, so `open` must rebuild the
 * panel from them and the extension's own state.
 */
export interface ExtensionView {
  /** Unique within this extension. */
  id: string;
  /** Names the view when its content is unavailable. */
  label: string;
  icon: PresetIconName;
  /**
   * Return null when the parameters are invalid or their subject is gone. The
   * host is finished with a panel once its last subscriber leaves.
   */
  open(params: JsonValue): Awaitable<SlotStateStore | null>;
}

export interface ReferenceItem {
  /** Unique within its provider and stable across restarts. */
  id: string;
  title: string;
  detail?: string;
}

export interface ReferenceContent {
  title: string;
  /** Plain text given to the model with the user's message. */
  text: string;
}

/** Items the user can attach to a message by typing `@`. */
export interface ExtensionReferenceProvider {
  /** Unique within this extension. */
  id: string;
  /** Names the kind of item, such as "Notes". */
  label: string;
  icon: PresetIconName;
  /** Best matches first. An empty query lists recent or notable items. */
  search(
    query: string,
    signal: AbortSignal,
  ): Promise<ReferenceItem[]> | ReferenceItem[];
  /** Return null when the item no longer exists. */
  read(
    itemId: string,
    signal: AbortSignal,
  ): Promise<ReferenceContent | null> | ReferenceContent | null;
}

/**
 * Runtime contribution produced when an extension is activated.
 */
export interface ExtensionRuntimeContribution {
  tools?: ExtensionTool[];
  services?: ExtensionServiceDefinition[];
  stateChannels?: ExtensionStateChannel[];
  slots?: ExtensionSlot[];
  views?: ExtensionView[];
  references?: ExtensionReferenceProvider[];
  metadata?: Record<string, unknown>;
  dispose?: () => Promise<void> | void;
}

/**
 * Extension contract. Extensions receive a host environment and return runtime contributions.
 */
export interface RagdollExtension {
  readonly manifest: ExtensionManifest;
  activate(
    host: ExtensionHostEnvironment,
    context: ExtensionContext,
  ): Promise<ExtensionRuntimeContribution> | ExtensionRuntimeContribution;
  deactivate?(context: ExtensionContext): Promise<void> | void;
}

// =============================================================================
// Registry Types
// =============================================================================

/**
 * Options for registering an extension with the registry.
 */
export interface RegisterOptions {
  /** Host environment surface provided to the extension */
  host: ExtensionHostEnvironment;
  /** Whether to replace an existing extension */
  replace?: boolean;
}

/**
 * Metadata summary describing the capabilities contributed by an extension instance.
 */
export interface ExtensionContributionMetadata {
  extensionId: string;
  manifest: ExtensionManifest;
  tools: string[];
  services: string[];
  stateChannels: string[];
  slots: string[];
  views: string[];
  references: string[];
}

/**
 * Event types emitted by the extension registry
 */
export type RegistryEventType =
  | "extension:registered"
  | "extension:unregistered"
  | "tools:changed"
  | "capability:registered"
  | "capability:removed";

export interface RegistryEventBase {
  type: RegistryEventType;
  extensionId: string;
  timestamp: number;
}

export interface RegistryBasicEvent extends RegistryEventBase {
  type: "extension:registered" | "extension:unregistered" | "tools:changed";
}

export interface RegistryCapabilityEvent extends RegistryEventBase {
  type: "capability:registered" | "capability:removed";
  capabilityType: ExtensionCapabilityType;
  capabilityId: string;
}

export type RegistryEvent = RegistryBasicEvent | RegistryCapabilityEvent;

/**
 * Callback for registry event subscriptions
 */
export type RegistryEventCallback = (
  event: RegistryEvent,
) => Promise<void> | void;

// =============================================================================
// Factory Types
// =============================================================================

export interface ExtensionConfig {
  id: string;
  name: string;
  version: string;
  description?: string;
  requiredCapabilities?: ReadonlyArray<ExtensionHostCapability>;
  optionalCapabilities?: ReadonlyArray<ExtensionHostCapability>;
  tools?:
    | ExtensionTool[]
    | ((
        host: ExtensionHostEnvironment,
        context: ExtensionContext,
      ) => ExtensionTool[]);
  services?:
    | ExtensionServiceDefinition[]
    | ((
        host: ExtensionHostEnvironment,
        context: ExtensionContext,
      ) => ExtensionServiceDefinition[]);
  stateChannels?:
    | ExtensionStateChannel[]
    | ((
        host: ExtensionHostEnvironment,
        context: ExtensionContext,
      ) => ExtensionStateChannel[]);
  slots?:
    | ExtensionSlot[]
    | ((
        host: ExtensionHostEnvironment,
        context: ExtensionContext,
      ) => ExtensionSlot[]);
  views?:
    | ExtensionView[]
    | ((
        host: ExtensionHostEnvironment,
        context: ExtensionContext,
      ) => ExtensionView[]);
  references?:
    | ExtensionReferenceProvider[]
    | ((
        host: ExtensionHostEnvironment,
        context: ExtensionContext,
      ) => ExtensionReferenceProvider[]);
  createRuntime?: (
    host: ExtensionHostEnvironment,
    context: ExtensionContext,
  ) =>
    | Promise<ExtensionRuntimeContribution | void>
    | ExtensionRuntimeContribution
    | void;
  onInitialize?: (
    context: ExtensionContext,
    host: ExtensionHostEnvironment,
  ) => Promise<void> | void;
  onDestroy?: (context: ExtensionContext) => Promise<void> | void;
}

// =============================================================================
// Host Capability Type Re-exports
// =============================================================================

export type {
  ExtensionHostCapability,
  ExtensionHostEnvironment,
  HostIpcBridge,
  HostLoggerCapability,
  HostScheduleOptions,
  HostSchedulerCapability,
  HostSchedulerPriority,
  HostStorageCapability,
  HostTimersCapability,
  HostConfigCapability,
  HostConversationEventsCapability,
  ConversationEventInput,
  EventTurnPolicy,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  PublishedConversationEvent,
  NotificationCallback,
  NotificationRequest,
};

// Re-export config schema types
export type {
  ConfigField,
  ConfigSchema,
  ConfigValues,
  ExtensionConfigStatus,
  OAuthConfig,
  OAuthTokens,
  OAuthConnectionStatus,
  OAuthState,
  HostOAuthCapability,
} from "./types/config-schema.js";

// Re-export Zod schema utilities
export {
  ConfigFieldSchema,
  ConfigSchemaSchema,
  OAuthConfigSchema,
  OAuthTokensSchema,
  OAuthStateSchema,
  configSchemaToZod,
  validateConfigValues,
  getMissingRequiredFields,
  applyConfigDefaults,
  z,
} from "./types/config-schema.js";
