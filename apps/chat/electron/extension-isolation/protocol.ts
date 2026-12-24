import {
  dailySummarySchema,
  milestoneSchema,
  OAuthStateSchema,
  presetIconSchema,
  serializedSlotStateSchema,
  toolDefinitionSchema,
  toolResultSchema,
  type ConfigSchema,
  type ConfigValues,
  type ExtensionConfigStatus,
  type ExtensionContext,
  type ExtensionHostCapability,
  type ExtensionManifest,
  type HostContext,
  type JsonValue,
  type ToolInputAnswer,
} from "@vokality/ragdoll-extensions";
import {
  draftSchema,
  slotActionRequestSchema,
} from "@vokality/ragdoll-extensions/slots";
import { z } from "zod";
import { conversationEventInputSchema } from "../domain/conversation.js";
import type { RpcMethod } from "./rpc.js";

/** Data the app itself sends to an extension. Its type is already known. */
const own = <T>() => z.custom<T>();
const done = z.undefined();
const id = z.string().min(1);
const topic = z.string().min(1).max(200);
const args = z.record(z.string(), z.unknown());
const metadata = z.record(z.string(), z.unknown()).optional();
const slotState = serializedSlotStateSchema.nullable();
const progress = z.object({
  current: z.number(),
  total: z.number(),
  label: z.string().optional(),
});

function method<Params, Result>(
  name: string,
  params: z.ZodType<Params>,
  result: z.ZodType<Result>,
): RpcMethod<Params, Result> {
  return { name, params, result };
}

export interface ActivationRequest {
  moduleUrl: string;
  manifest: ExtensionManifest;
  config?: Record<string, unknown>;
  context: ExtensionContext;
  host: HostDescription;
}

/** What the host grants, with the values an extension can read at once. */
export interface HostDescription {
  capabilities: ExtensionHostCapability[];
  signals: Partial<HostContext>;
  config?: ConfigSnapshot & { schema: ConfigSchema };
  oauth?: z.infer<typeof OAuthStateSchema>;
  daily?: {
    publish: boolean;
    celebrate: boolean;
    milestones: boolean;
    summaries?: DailySummaries;
    sky?: DailySky;
  };
}
export interface ConfigSnapshot {
  values: ConfigValues;
  status: ExtensionConfigStatus;
}
type DailySummaries = readonly z.infer<typeof dailySummarySchema>[];
type DailySky = { value: z.infer<typeof dailySummarySchema>["sky"] };

const contributionSchema = z.object({
  tools: z.array(
    z.object({
      definition: toolDefinitionSchema,
      activity: z
        .union([
          z.literal(false),
          z.object({ label: z.string(), slotId: z.string().optional() }),
        ])
        .optional(),
      effect: z.enum(["read", "write", "destructive"]).optional(),
      validates: z.boolean(),
      confirms: z.boolean(),
    }),
  ),
  services: z.array(z.object({ name: id, description: z.string().optional() })),
  stateChannels: z.array(z.object({ id, description: z.string().optional() })),
  slots: z.array(
    z.object({
      id,
      label: z.string(),
      icon: presetIconSchema,
      priority: z.number(),
      suggestion: draftSchema.optional(),
      state: slotState,
    }),
  ),
  views: z.array(z.object({ id, label: z.string(), icon: presetIconSchema })),
  references: z.array(
    z.object({ id, label: z.string(), icon: presetIconSchema }),
  ),
});
export type ContributionDescription = z.infer<typeof contributionSchema>;

/** Calls the app makes to an extension's process. */
export const extensionMethods = {
  activate: method("activate", own<ActivationRequest>(), contributionSchema),
  deactivate: method("deactivate", done, done),
  ping: method("ping", done, done),
  validateTool: method(
    "validateTool",
    z.object({ name: id, args }),
    z.object({
      valid: z.boolean(),
      error: z.string().optional(),
      retryable: z.boolean().optional(),
    }),
  ),
  confirmTool: method("confirmTool", z.object({ name: id, args }), z.string()),
  runTool: method(
    "runTool",
    z.object({
      callId: id,
      name: id,
      args,
      input: own<ToolInputAnswer>().optional(),
      metadata,
    }),
    toolResultSchema,
  ),
  callService: method(
    "callService",
    z.object({ name: id, payload: z.unknown().optional(), metadata }),
    z.unknown(),
  ),
  readChannel: method("readChannel", id, z.unknown()),
  watchChannel: method("watchChannel", id, done),
  runSlotAction: method(
    "runSlotAction",
    z.object({ slotId: id, request: slotActionRequestSchema }),
    done,
  ),
  openView: method(
    "openView",
    z.object({ key: id, viewId: id, params: own<JsonValue>() }),
    z.object({ open: z.boolean(), state: slotState }),
  ),
  runViewAction: method(
    "runViewAction",
    z.object({ key: id, request: slotActionRequestSchema }),
    done,
  ),
  closeView: method("closeView", id, done),
  searchReferences: method(
    "searchReferences",
    z.object({ providerId: id, query: z.string() }),
    z.array(z.object({ id, title: z.string(), detail: z.string().optional() })),
  ),
  readReference: method(
    "readReference",
    z.object({ providerId: id, itemId: id }),
    z.object({ title: z.string(), text: z.string() }).nullable(),
  ),
  signalsChanged: method("signalsChanged", own<Partial<HostContext>>(), done),
  resumed: method("resumed", done, done),
  configChanged: method("configChanged", own<ConfigSnapshot>(), done),
  oauthChanged: method("oauthChanged", OAuthStateSchema, done),
  dailySummariesChanged: method(
    "dailySummariesChanged",
    own<DailySummaries>(),
    done,
  ),
  dailySkyChanged: method("dailySkyChanged", own<DailySky>(), done),
  milestoneReached: method("milestoneReached", milestoneSchema, done),
  topicMessage: method(
    "topicMessage",
    z.object({ topic, payload: z.unknown().optional() }),
    done,
  ),
};

const stored = { extensionId: z.string(), key: z.string() };
const logLineSchema = z.object({
  level: z.enum(["debug", "info", "warn", "error"]),
  message: z.string().max(8_000),
  metadata,
});
export type LogLine = z.infer<typeof logLineSchema>;

/** Calls an extension's process makes to the app. None of this is trusted. */
export const hostMethods = {
  slotChanged: method(
    "slotChanged",
    z.object({ slotId: id, state: slotState }),
    done,
  ),
  viewChanged: method(
    "viewChanged",
    z.object({ key: id, state: slotState }),
    done,
  ),
  channelChanged: method(
    "channelChanged",
    z.object({ channelId: id, state: z.unknown().optional() }),
    done,
  ),
  toolProgress: method(
    "toolProgress",
    z.object({ callId: id, progress }),
    done,
  ),
  log: method("log", logLineSchema, done),
  readStorage: method("readStorage", z.object(stored), z.unknown()),
  writeStorage: method(
    "writeStorage",
    z.object({ ...stored, value: z.unknown().optional() }),
    done,
  ),
  deleteStorage: method("deleteStorage", z.object(stored), done),
  listStorage: method("listStorage", z.string(), z.array(z.string())),
  publishEvent: method(
    "publishEvent",
    conversationEventInputSchema,
    z.object({ eventId: z.string() }),
  ),
  notify: method(
    "notify",
    z.object({
      title: z.string(),
      body: z.string().optional(),
      silent: z.boolean().optional(),
      slotId: z.string().optional(),
      metadata,
    }),
    done,
  ),
  setConfigValue: method(
    "setConfigValue",
    z.object({
      key: z.string(),
      value: z.union([z.string(), z.number(), z.boolean()]),
    }),
    done,
  ),
  startSignIn: method("startSignIn", done, z.string()),
  getAccessToken: method("getAccessToken", done, z.string().nullable()),
  signOut: method("signOut", done, done),
  publishTopic: method(
    "publishTopic",
    z.object({ topic, payload: z.unknown().optional() }),
    done,
  ),
  subscribeTopic: method("subscribeTopic", topic, done),
  unsubscribeTopic: method("unsubscribeTopic", topic, done),
  publishDailySummary: method(
    "publishDailySummary",
    dailySummarySchema.nullable(),
    done,
  ),
  celebrate: method("celebrate", milestoneSchema, done),
};
