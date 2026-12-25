import type { HostDailyActivity } from "../daily-activity.js";
import type { HostSignals } from "../host-context.js";
/**
 * Host environment capability contracts shared with every extension at runtime.
 */

import type {
  ConfigSchema,
  ConfigValues,
  ExtensionConfigStatus,
  HostOAuthCapability,
} from "./config-schema.js";

/**
 * Core capability buckets that a host environment can expose.
 */
export type ExtensionHostCapability = Exclude<
  keyof ExtensionHostEnvironment,
  "capabilities"
>;

/** Persisted conversation events use `domain.event` names. */
export const CONVERSATION_EVENT_TYPE_PATTERN: RegExp =
  /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/;

/** Tool names required by an event turn use `snake_case`. */
export const REQUIRED_TOOL_NAME_PATTERN: RegExp =
  /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/**
 * Notification payload forwarded to the host.
 */
export interface NotificationRequest {
  title: string;
  body?: string;
  silent?: boolean;
  /**
   * Card to open when the user selects the notification. Must be a slot this
   * extension contributes. Defaults to the extension's only slot.
   */
  slotId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Callback invoked when an extension requests a notification.
 */
export type NotificationCallback = (notification: NotificationRequest) => void;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export type EventTurnPolicy = "record-only" | "start-turn";

export interface ConversationEventInput<
  TPayload extends JsonObject = JsonObject,
> {
  type: string;
  payload: TPayload;
  turnPolicy: EventTurnPolicy;
  /** Tool owned by this extension that must succeed before the event turn may finish. */
  requiredToolName?: string;
  deduplicationKey?: string;
  /** Only the latest pending event of this type for this extension remains useful. */
  replacesPending?: boolean;
}

export interface PublishedConversationEvent {
  eventId: string;
}

export interface HostConversationEventsCapability {
  publish(event: ConversationEventInput): Promise<PublishedConversationEvent>;
}

/**
 * Storage surface scoped per extension.
 */
export interface HostStorageCapability {
  /** Stored values are untrusted; extensions validate their own state schemas. */
  read(extensionId: string, key: string): Promise<unknown>;
  write(extensionId: string, key: string, value: unknown): Promise<void>;
  delete(extensionId: string, key: string): Promise<void>;
  list(extensionId: string): Promise<string[]>;
}

/**
 * Timers surface for scheduling callbacks.
 */
export interface HostTimersCapability {
  /** Reconcile wall-clock deadlines after a suspended host resumes. */
  onResume?(listener: () => void): () => void;
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, intervalMs: number): unknown;
  clearInterval(handle: unknown): void;
}

export type HostSchedulerPriority = "low" | "normal" | "high";

export interface HostScheduleOptions {
  delayMs?: number;
  priority?: HostSchedulerPriority;
}

/**
 * Cooperative scheduler for longer running work.
 */
export interface HostSchedulerCapability {
  schedule(
    task: () => Promise<void> | void,
    options?: HostScheduleOptions,
  ): Promise<void>;
}

/**
 * IPC bridge for broadcasting and subscribing to host channels.
 */
export interface HostIpcBridge {
  publish(channelId: string, payload: unknown): Promise<void> | void;
  subscribe(
    channelId: string,
    listener: (payload: unknown) => void,
  ): () => void;
}

/**
 * Structured logger for extensions.
 */
export interface HostLoggerCapability {
  debug(message: string, metadata?: Record<string, unknown>): void;
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
}

/**
 * Configuration capability for extensions that declare a configSchema.
 * Allows extensions to read/write their configuration values.
 */
export interface HostConfigCapability {
  /**
   * Get the config schema for this extension (from package.json)
   */
  getSchema(): ConfigSchema;

  /**
   * Get current configuration values
   */
  getValues(): ConfigValues;

  /**
   * Get configuration status (is configured, missing fields, etc.)
   */
  getStatus(): ExtensionConfigStatus;

  /**
   * Subscribe to config value changes
   */
  subscribe(listener: (values: ConfigValues) => void): () => void;

  /**
   * Update a config value (triggers persistence)
   * Note: Host may validate against schema
   */
  setValue(key: string, value: string | number | boolean): Promise<void>;

  /**
   * Check if the extension is fully configured
   */
  isConfigured(): boolean;
}

/**
 * Environment object delivered to every extension at runtime.
 */
export interface ExtensionHostEnvironment extends Partial<HostSignals> {
  readonly capabilities: ReadonlySet<ExtensionHostCapability>;
  readonly dailyActivity?: HostDailyActivity;
  readonly storage?: HostStorageCapability;
  readonly notifications?: NotificationCallback;
  readonly conversationEvents?: HostConversationEventsCapability;
  readonly timers?: HostTimersCapability;
  readonly scheduler?: HostSchedulerCapability;
  readonly ipc?: HostIpcBridge;
  readonly logger?: HostLoggerCapability;

  /**
   * OAuth capability - present if extension declares oauth in package.json
   * Host handles the OAuth flow and token management
   */
  readonly oauth?: HostOAuthCapability;

  /**
   * Config capability - present if extension declares configSchema in package.json
   * Host handles config storage and UI for collecting values
   */
  readonly config?: HostConfigCapability;
}

/**
 * Host environment field that implements each advertised capability.
 * A host must both list the capability in `capabilities` and provide this field.
 */
export const HOST_CAPABILITY_FIELDS: {
  readonly [K in ExtensionHostCapability]: K;
} = {
  lifecycle: "lifecycle",
  appWindow: "appWindow",
  power: "power",
  connectivity: "connectivity",
  dailyActivity: "dailyActivity",
  storage: "storage",
  notifications: "notifications",
  conversationEvents: "conversationEvents",
  timers: "timers",
  scheduler: "scheduler",
  ipc: "ipc",
  logger: "logger",
  oauth: "oauth",
  config: "config",
};
