/**
 * Event-driven extension registry that manages runtime contributions and capability maps.
 */

import { DeadlineError, withDeadline } from "./deadline.js";
import { scopeHostSignals } from "./scope-host-signals.js";
import { toolDefinitionSchema, toolResultSchema } from "./tool-schema.js";
import type {
  ExtensionContributionMetadata,
  ExtensionContext,
  ExtensionReferenceProvider,
  ExtensionRuntimeContribution,
  ExtensionServiceDefinition,
  ExtensionStateChannel,
  ExtensionTool,
  ExtensionView,
  RagdollExtension,
  RegisterOptions,
  RegistryEvent,
  RegistryEventCallback,
  RegistryEventType,
  ToolCallOptions,
  ToolDefinition,
  ToolEffect,
  ToolExecutionContext,
  ToolResult,
  ValidationResult,
} from "./types.js";
import {
  HOST_CAPABILITY_FIELDS,
  type ExtensionHostCapability,
  type ExtensionHostEnvironment,
} from "./types/host-environment.js";
import { z } from "zod";
import { draftSchema, type ExtensionSlot } from "./slots.js";
import { presetIconSchema, type PresetIconName } from "./preset-icon.js";

interface ToolEntry {
  extensionId: string;
  tool: ExtensionTool;
  activity?: { label: string; icon: PresetIconName };
}

class RegistrationCleanupError extends AggregateError {
  readonly cleanupError: unknown;

  constructor(
    extensionId: string,
    registrationError: unknown,
    cleanupError: unknown,
  ) {
    super(
      [registrationError, cleanupError],
      `Extension '${extensionId}' registration and cleanup failed.`,
    );
    this.cleanupError = cleanupError;
  }
}

interface ServiceEntry {
  extensionId: string;
  definition: ExtensionServiceDefinition;
}

interface StateChannelEntry {
  extensionId: string;
  channel: ExtensionStateChannel;
}

interface SlotEntry {
  instanceId: string;
  extensionId: string;
  slot: ExtensionSlot;
}

interface ViewEntry {
  extensionId: string;
  view: ExtensionView;
}

interface ReferenceEntry {
  extensionId: string;
  provider: ExtensionReferenceProvider;
}

interface ContributedCapabilities {
  tools: string[];
  services: string[];
  stateChannels: string[];
  slots: string[];
  views: string[];
  references: string[];
}

interface RegisteredExtension {
  releaseSignals(): void;
  extension: RagdollExtension;
  host: ExtensionHostEnvironment;
  context: ExtensionContext;
  contribution: ExtensionRuntimeContribution;
  registeredAt: number;
  capabilities: ContributedCapabilities;
}

class RegistryEventBus {
  private listeners: Map<RegistryEventType, Set<RegistryEventCallback>> =
    new Map();
  private readonly onListenerError: (error: unknown) => void;

  constructor(onListenerError: (error: unknown) => void) {
    this.onListenerError = onListenerError;
  }

  on(
    eventType: RegistryEventType,
    callback: RegistryEventCallback,
  ): () => void {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set());
    }
    this.listeners.get(eventType)!.add(callback);
    return () => {
      this.listeners.get(eventType)?.delete(callback);
    };
  }

  async emit(event: RegistryEvent): Promise<void> {
    const callbacks = this.listeners.get(event.type);
    if (!callbacks || callbacks.size === 0) {
      return;
    }

    const executions = Array.from(callbacks).map(async (callback) => {
      try {
        await callback(event);
      } catch (error) {
        this.onListenerError(error);
      }
    });

    await Promise.allSettled(executions);
  }

  getListenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) {
      count += set.size;
    }
    return count;
  }

  clear(eventType?: RegistryEventType): void {
    if (eventType) {
      this.listeners.delete(eventType);
      return;
    }
    this.listeners.clear();
  }
}

function ensureHostCapabilities(
  extensionId: string,
  required: ReadonlyArray<ExtensionHostCapability>,
  host: ExtensionHostEnvironment,
): void {
  for (const capability of required) {
    if (!host.capabilities.has(capability)) {
      throw new Error(
        `Extension '${extensionId}' requires missing host capability '${capability}'. Update the host environment to provide it.`,
      );
    }
  }
  for (const capability of host.capabilities) {
    const field = HOST_CAPABILITY_FIELDS[capability];
    if (host[field] === undefined) {
      throw new Error(
        `Extension '${extensionId}' was offered host capability '${capability}' without an implementation.`,
      );
    }
  }
}

function assertHasCapabilities(
  extensionId: string,
  contribution: ExtensionRuntimeContribution,
): void {
  const hasCapability = Boolean(
    (contribution.tools && contribution.tools.length > 0) ||
    (contribution.services && contribution.services.length > 0) ||
    (contribution.stateChannels && contribution.stateChannels.length > 0) ||
    (contribution.slots && contribution.slots.length > 0) ||
    (contribution.views && contribution.views.length > 0) ||
    (contribution.references && contribution.references.length > 0),
  );
  if (!hasCapability) {
    throw new Error(
      `Extension '${extensionId}' did not register any tools, services, state channels, slots, views, or references.`,
    );
  }
}

function assertUniqueCapabilityIds(
  extensionId: string,
  capabilityType: string,
  ids: string[],
): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id) {
      throw new Error(
        `Extension '${extensionId}' registered a ${capabilityType} with an empty ID.`,
      );
    }
    if (seen.has(id)) {
      throw new Error(
        `Extension '${extensionId}' registered duplicate ${capabilityType} capability '${id}'.`,
      );
    }
    seen.add(id);
  }
}

const toolEffectSchema = z.enum(["read", "write", "destructive"]);
const contributionLabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\r\n]+$/);
const activitySchema = z.strictObject({
  label: contributionLabelSchema,
  slotId: z.string().min(1).optional(),
});

function assertValidContribution(
  extensionId: string,
  contribution: ExtensionRuntimeContribution | null | undefined,
): asserts contribution is ExtensionRuntimeContribution {
  if (!contribution || typeof contribution !== "object") {
    throw new Error(
      `Extension '${extensionId}' did not return a runtime contribution.`,
    );
  }

  const capabilities = summarizeCapabilities(contribution);
  assertUniqueCapabilityIds(extensionId, "tool", capabilities.tools);
  assertUniqueCapabilityIds(extensionId, "service", capabilities.services);
  assertUniqueCapabilityIds(
    extensionId,
    "state channel",
    capabilities.stateChannels,
  );
  assertUniqueCapabilityIds(extensionId, "slot", capabilities.slots);
  assertUniqueCapabilityIds(extensionId, "view", capabilities.views);
  assertUniqueCapabilityIds(extensionId, "reference", capabilities.references);
  assertHasCapabilities(extensionId, contribution);
  for (const slot of contribution.slots ?? []) {
    contributionLabelSchema.parse(slot.label);
    presetIconSchema.parse(slot.icon);
    if (slot.suggestion !== undefined) draftSchema.parse(slot.suggestion);
  }
  for (const { label, icon } of [
    ...(contribution.views ?? []),
    ...(contribution.references ?? []),
  ]) {
    presetIconSchema.parse(icon);
    contributionLabelSchema.parse(label);
  }
  for (const { activity, definition, effect } of contribution.tools ?? []) {
    const parsed = toolDefinitionSchema.safeParse(definition);
    if (!parsed.success) {
      throw new Error(
        `Extension '${extensionId}' tool '${definition.function.name}' has an invalid definition: ${z.prettifyError(parsed.error)}`,
      );
    }
    if (effect !== undefined) toolEffectSchema.parse(effect);
    if (activity === undefined || activity === false) continue;
    const { slotId } = activitySchema.parse(activity);
    if (slotId && !capabilities.slots.includes(slotId)) {
      throw new Error(
        `Extension '${extensionId}' does not own activity slot '${slotId}'.`,
      );
    }
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function deactivateExtension(
  extension: RagdollExtension,
  context: ExtensionContext,
  contribution: ExtensionRuntimeContribution | undefined,
  timeoutMs: number,
): Promise<void> {
  const errors: unknown[] = [];
  const message = `Extension '${extension.manifest.id}' took too long to stop.`;

  try {
    await withDeadline(
      (async () => contribution?.dispose?.())(),
      timeoutMs,
      message,
    );
  } catch (error) {
    errors.push(error);
  }

  try {
    await withDeadline(
      (async () => extension.deactivate?.(context))(),
      timeoutMs,
      message,
    );
  } catch (error) {
    errors.push(error);
  }

  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(
      errors,
      `Extension '${extension.manifest.id}' cleanup failed.`,
    );
  }
}

function summarizeCapabilities(
  contribution: ExtensionRuntimeContribution,
): ContributedCapabilities {
  return {
    tools:
      contribution.tools?.map((tool) => tool.definition.function.name) ?? [],
    services: contribution.services?.map((service) => service.name) ?? [],
    stateChannels:
      contribution.stateChannels?.map((channel) => channel.id) ?? [],
    slots: contribution.slots?.map((slot) => slot.id) ?? [],
    views: contribution.views?.map((view) => view.id) ?? [],
    references: contribution.references?.map((provider) => provider.id) ?? [],
  };
}

function getServiceKey(extensionId: string, serviceName: string): string {
  return `${extensionId}::${serviceName}`;
}

function getChannelKey(channelId: string): string {
  return channelId;
}

/** How long the host waits for extension code before it carries on without it. */
interface ExtensionDeadlines {
  /** Starting, including reading saved state. */
  activateMs: number;
  /** Each of the two cleanup steps. */
  cleanupMs: number;
  /** A tool call that has reported no progress. */
  toolMs: number;
  /** A tool call after the user stopped it. */
  stoppedToolMs: number;
}

const DEFAULT_DEADLINES: ExtensionDeadlines = {
  activateMs: 15_000,
  cleanupMs: 3_000,
  toolMs: 120_000,
  stoppedToolMs: 1_000,
};

export class ExtensionRegistry {
  private readonly dependencies: ExtensionRegistryDependencies;
  private readonly deadlines: ExtensionDeadlines;
  private readonly extensions = new Map<string, RegisteredExtension>();
  private readonly toolIndex = new Map<string, ToolEntry>();
  private readonly serviceIndex = new Map<string, ServiceEntry>();
  private readonly stateChannelIndex = new Map<string, StateChannelEntry>();
  private readonly slotIndex = new Map<string, SlotEntry>();
  private readonly eventBus: RegistryEventBus;
  private instanceCounter = 0;
  private readonly pendingRegistrations = new Map<string, Promise<void>>();
  private readonly pendingUnregistrations = new Map<string, Promise<boolean>>();
  private readonly activeToolCalls = new Map<string, Set<AbortController>>();
  private destroyed = false;

  constructor(dependencies: ExtensionRegistryDependencies) {
    this.dependencies = dependencies;
    this.eventBus = new RegistryEventBus(dependencies.onListenerError);
    this.deadlines = { ...DEFAULT_DEADLINES, ...dependencies.deadlines };
  }

  register(
    extension: RagdollExtension,
    options: RegisterOptions,
  ): Promise<void> {
    if (this.destroyed)
      return Promise.reject(new Error("Extension registry is destroyed"));
    const id = extension.manifest?.id;
    if (!id)
      return Promise.reject(new Error("Extension manifest ID is required"));
    if (this.pendingRegistrations.has(id)) {
      return Promise.reject(
        new Error(`Extension '${id}' registration is already in progress`),
      );
    }
    const pending = Promise.resolve().then(() =>
      this.registerRuntime(extension, options),
    );
    this.pendingRegistrations.set(id, pending);
    const release = () => {
      if (this.pendingRegistrations.get(id) === pending)
        this.pendingRegistrations.delete(id);
    };
    void pending.then(release, release);
    return pending;
  }

  private async registerRuntime(
    extension: RagdollExtension,
    options: RegisterOptions,
  ): Promise<void> {
    const environment = options.host;
    if (!environment) {
      throw new Error(
        "Extension host environment is required when registering an extension.",
      );
    }

    const manifest = extension.manifest;
    if (!manifest?.id || !manifest.name || !manifest.version) {
      throw new Error(
        "Extensions must define a manifest with non-empty 'id', 'name', and 'version' fields.",
      );
    }
    const extensionId = manifest.id;

    const existing = this.extensions.get(extensionId);
    if (existing && !options.replace) {
      throw new Error(
        `Extension '${extensionId}' is already registered. Use { replace: true } to override the existing instance.`,
      );
    }

    ensureHostCapabilities(
      extensionId,
      manifest.requiredCapabilities,
      environment,
    );
    const { host, releaseSignals } = scopeHostSignals(environment, manifest);

    const context: ExtensionContext = {
      instanceId: `${extensionId}-${++this.instanceCounter}`,
      createdAt: this.dependencies.now(),
    };

    let contribution: ExtensionRuntimeContribution | undefined;
    try {
      if (this.destroyed) throw new Error("Extension registry is destroyed");
      contribution = await this.activate(extension, host, context);
      if (this.destroyed)
        throw new Error("Extension registry was destroyed during activation");
      assertValidContribution(extensionId, contribution);
      this.ensureNoConflicts(extensionId, contribution);

      if (existing || this.pendingUnregistrations.has(extensionId)) {
        await this.unregister(extensionId).catch((error: unknown) => {
          // Too slow to stop is no reason to end up with neither version.
          if (!(error instanceof DeadlineError)) throw error;
          this.dependencies.onListenerError(error);
        });
      }

      if (this.destroyed)
        throw new Error("Extension registry was destroyed during registration");
      // Replacement cleanup yields to user lifecycle callbacks. Recheck global
      // capability ownership before committing after that asynchronous boundary.
      this.ensureNoConflicts(extensionId, contribution);
      const capabilities = summarizeCapabilities(contribution);
      this.addContributionIndices(manifest, context, contribution);
      this.extensions.set(extensionId, {
        releaseSignals,
        extension,
        host,
        context,
        contribution,
        registeredAt: Date.now(),
        capabilities,
      });

      await this.emitCapabilityEvents(
        "capability:registered",
        extensionId,
        capabilities,
      );
      await this.eventBus.emit({
        type: "extension:registered",
        extensionId,
        timestamp: Date.now(),
      });
      await this.eventBus.emit({
        type: "tools:changed",
        extensionId,
        timestamp: Date.now(),
      });
    } catch (error) {
      if (this.extensions.get(extensionId)?.context !== context) {
        releaseSignals();
        try {
          await deactivateExtension(
            extension,
            context,
            contribution,
            this.deadlines.cleanupMs,
          );
        } catch (cleanupError) {
          throw new RegistrationCleanupError(extensionId, error, cleanupError);
        }
      }
      throw error;
    }
  }

  async unregister(extensionId: string): Promise<boolean> {
    const inFlight = this.pendingUnregistrations.get(extensionId);
    if (inFlight) {
      return inFlight;
    }

    const registered = this.extensions.get(extensionId);
    if (!registered) {
      return false;
    }

    const operation = (async () => {
      this.extensions.delete(extensionId);
      this.abortActiveTools(
        extensionId,
        new Error(`Extension '${extensionId}' was unloaded.`),
      );
      registered.releaseSignals();
      this.removeContributionIndices(extensionId, registered.contribution);
      await this.emitCapabilityEvents(
        "capability:removed",
        extensionId,
        registered.capabilities,
      );

      await this.eventBus.emit({
        type: "extension:unregistered",
        extensionId,
        timestamp: Date.now(),
      });
      await this.eventBus.emit({
        type: "tools:changed",
        extensionId,
        timestamp: Date.now(),
      });

      await deactivateExtension(
        registered.extension,
        registered.context,
        registered.contribution,
        this.deadlines.cleanupMs,
      );

      return true;
    })();

    this.pendingUnregistrations.set(extensionId, operation);
    try {
      return await operation;
    } finally {
      if (this.pendingUnregistrations.get(extensionId) === operation) {
        this.pendingUnregistrations.delete(extensionId);
      }
    }
  }

  private abortActiveTools(extensionId: string, reason: Error): void {
    const active = this.activeToolCalls.get(extensionId);
    if (!active) return;
    for (const controller of [...active]) {
      controller.abort(reason);
    }
  }

  private async activate(
    extension: RagdollExtension,
    host: ExtensionHostEnvironment,
    context: ExtensionContext,
  ): Promise<ExtensionRuntimeContribution> {
    const activation = (async () => extension.activate(host, context))();
    try {
      return await withDeadline(
        activation,
        this.deadlines.activateMs,
        `Extension '${extension.manifest.id}' took too long to start.`,
      );
    } catch (error) {
      // Nobody is waiting for a late start any more, so stop what it began.
      if (error instanceof DeadlineError)
        void activation
          .then((late) => late.dispose?.())
          .catch(this.dependencies.onListenerError);
      throw error;
    }
  }

  has(extensionId: string): boolean {
    return this.extensions.has(extensionId);
  }

  getExtension(
    extensionId: string,
  ): RegisteredExtension["extension"] | undefined {
    return this.extensions.get(extensionId)?.extension;
  }

  getContributionMetadata(
    extensionId: string,
  ): ExtensionContributionMetadata | undefined {
    const registered = this.extensions.get(extensionId);
    if (!registered) {
      return undefined;
    }

    return {
      extensionId,
      manifest: registered.extension.manifest,
      tools: registered.capabilities.tools,
      services: registered.capabilities.services,
      stateChannels: registered.capabilities.stateChannels,
      slots: registered.capabilities.slots,
      views: registered.capabilities.views,
      references: registered.capabilities.references,
    };
  }

  getExtensionIds(): string[] {
    return Array.from(this.extensions.keys());
  }

  getAllTools(): ToolDefinition[] {
    const tools: ToolDefinition[] = [];
    for (const entry of this.toolIndex.values()) {
      tools.push(entry.tool.definition);
    }
    return tools;
  }

  getToolsByExtension(extensionId: string): ToolDefinition[] {
    return (
      this.extensions
        .get(extensionId)
        ?.contribution.tools?.map((tool) => tool.definition) ?? []
    );
  }

  getServices(): Array<{
    extensionId: string;
    definition: ExtensionServiceDefinition;
  }> {
    return Array.from(this.serviceIndex.values()).map((entry) => ({
      extensionId: entry.extensionId,
      definition: entry.definition,
    }));
  }

  getStateChannels(): Array<{
    extensionId: string;
    channel: ExtensionStateChannel;
  }> {
    return Array.from(this.stateChannelIndex.values()).map((entry) => ({
      extensionId: entry.extensionId,
      channel: entry.channel,
    }));
  }

  getStateChannel(
    channelId: string,
  ): { extensionId: string; channel: ExtensionStateChannel } | undefined {
    const entry = this.stateChannelIndex.get(getChannelKey(channelId));
    return entry
      ? { extensionId: entry.extensionId, channel: entry.channel }
      : undefined;
  }

  /** Resolve presentation from the registered owner, independent of the model schema. */
  getToolActivity(toolName: string): ToolEntry["activity"] {
    const activity = this.toolIndex.get(toolName)?.activity;
    return activity && { ...activity };
  }

  /** Who owns a tool and what it does. An undeclared effect is a write. */
  getToolOwner(
    toolName: string,
  ):
    | { extensionId: string; extensionName: string; effect: ToolEffect }
    | undefined {
    const entry = this.toolIndex.get(toolName);
    const owner = entry && this.extensions.get(entry.extensionId);
    return (
      entry &&
      owner && {
        extensionId: entry.extensionId,
        extensionName: owner.extension.manifest.name,
        effect: entry.tool.effect ?? "write",
      }
    );
  }

  /** The extension's own wording for approving a call. Validate `args` first. */
  async getToolConfirmation(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<string | undefined> {
    const confirmation = this.toolIndex.get(toolName)?.tool.confirmation;
    if (!confirmation) return undefined;
    try {
      return z
        .string()
        .trim()
        .min(1)
        .parse(await confirmation(args));
    } catch (error) {
      // The host still asks, in its own words.
      this.dependencies.onListenerError(error);
      return undefined;
    }
  }

  hasTool(toolName: string): boolean {
    return this.toolIndex.has(toolName);
  }

  async validateTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<ValidationResult> {
    const entry = this.toolIndex.get(toolName);
    if (!entry) {
      return { valid: false, error: `Unknown tool: '${toolName}'` };
    }
    const { validate } = entry.tool;
    if (!validate) return { valid: true };
    try {
      return await validate(args);
    } catch (error) {
      return { valid: false, error: getErrorMessage(error) };
    }
  }

  async executeTool(
    toolName: string,
    args: Record<string, unknown>,
    options: ToolCallOptions = {},
  ): Promise<ToolResult> {
    const entry = this.toolIndex.get(toolName);
    if (!entry) {
      return { success: false, error: `Unknown tool: '${toolName}'` };
    }

    const validation = await this.validateTool(toolName, args);
    if (!validation.valid) {
      return {
        success: false,
        error: validation.error,
        retryable: validation.retryable,
      };
    }

    try {
      const result = await this.runTool(entry, args, options);
      const parsed = toolResultSchema.safeParse(result);
      if (!parsed.success)
        throw new Error(
          `Tool '${toolName}' returned an unreadable result: ${z.prettifyError(parsed.error)}`,
        );
      return parsed.data;
    } catch (error) {
      return {
        success: false,
        error: getErrorMessage(error),
      };
    }
  }

  /** Runs a handler that may never settle, ignore the stop signal, or both. */
  private runTool(
    { extensionId, tool }: ToolEntry,
    args: Record<string, unknown>,
    options: ToolCallOptions,
  ): Promise<ToolResult> {
    const { toolMs, stoppedToolMs } = this.deadlines;
    const name = tool.definition.function.name;
    const expired = new AbortController();
    let activeForExtension = this.activeToolCalls.get(extensionId);
    if (!activeForExtension) {
      activeForExtension = new Set();
      this.activeToolCalls.set(extensionId, activeForExtension);
    }
    activeForExtension.add(expired);
    const signal = options.signal
      ? AbortSignal.any([options.signal, expired.signal])
      : expired.signal;

    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const allow = (ms: number, message: string) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const error = new DeadlineError(message);
          signal.removeEventListener("abort", waitForStop);
          expired.abort(error);
          reject(error);
        }, ms);
      };
      const waitForWork = () => {
        if (!signal.aborted)
          allow(
            toolMs,
            `Tool '${name}' stopped responding. It may have finished part of the work, so check before trying again.`,
          );
      };
      const waitForStop = () =>
        allow(
          stoppedToolMs,
          `Tool '${name}' was stopped before it reported a result. It may still finish.`,
        );

      signal.addEventListener("abort", waitForStop, { once: true });
      if (signal.aborted) waitForStop();
      waitForWork();
      const context: ToolExecutionContext = {
        extensionId,
        signal,
        reportProgress: (progress) => {
          waitForWork();
          options.reportProgress?.(progress);
        },
        input: options.input,
        metadata: options.metadata,
      };
      void (async () => tool.handler(args, context))()
        .then(resolve, reject)
        .finally(() => {
          clearTimeout(timer);
          signal.removeEventListener("abort", waitForStop);
          activeForExtension.delete(expired);
          if (activeForExtension.size === 0) {
            this.activeToolCalls.delete(extensionId);
          }
        });
    });
  }

  async invokeService(
    extensionId: string,
    serviceName: string,
    payload: unknown,
    metadata?: Record<string, unknown>,
  ): Promise<unknown> {
    const key = getServiceKey(extensionId, serviceName);
    const entry = this.serviceIndex.get(key);
    if (!entry) {
      throw new Error(
        `Service '${serviceName}' is not registered for extension '${extensionId}'.`,
      );
    }

    const registered = this.extensions.get(extensionId);
    if (!registered) {
      throw new Error(`Extension '${extensionId}' is not registered.`);
    }

    return entry.definition.handler(payload, {
      extensionId,
      host: registered.host,
      metadata,
    });
  }

  onToolsChanged(callback: RegistryEventCallback): () => void {
    return this.eventBus.on("tools:changed", callback);
  }

  onExtensionRegistered(callback: RegistryEventCallback): () => void {
    return this.eventBus.on("extension:registered", callback);
  }

  onExtensionUnregistered(callback: RegistryEventCallback): () => void {
    return this.eventBus.on("extension:unregistered", callback);
  }

  on(
    eventType: RegistryEventType,
    callback: RegistryEventCallback,
  ): () => void {
    return this.eventBus.on(eventType, callback);
  }

  off(eventType?: RegistryEventType): void {
    this.eventBus.clear(eventType);
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    for (const extensionId of [...this.activeToolCalls.keys()]) {
      this.abortActiveTools(
        extensionId,
        new Error("Extension registry was destroyed."),
      );
    }
    const registrations = await Promise.allSettled(
      this.pendingRegistrations.values(),
    );
    const errors: unknown[] = [];
    for (const registration of registrations) {
      if (
        registration.status === "rejected" &&
        registration.reason instanceof RegistrationCleanupError
      ) {
        errors.push(registration.reason.cleanupError);
      }
    }
    // Together, so one extension that will not stop delays quitting only once.
    const ids = new Set([
      ...this.extensions.keys(),
      ...this.pendingUnregistrations.keys(),
    ]);
    const removals = await Promise.allSettled(
      Array.from(ids, (id) => this.unregister(id)),
    );
    for (const removal of removals) {
      if (removal.status === "rejected") errors.push(removal.reason);
    }
    this.eventBus.clear();

    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(
        errors,
        "Multiple extensions failed during registry cleanup.",
      );
    }
  }

  getStats(): {
    extensionCount: number;
    toolCount: number;
    listenerCount: number;
  } {
    return {
      extensionCount: this.extensions.size,
      toolCount: this.toolIndex.size,
      listenerCount: this.eventBus.getListenerCount(),
    };
  }

  private ensureNoConflicts(
    extensionId: string,
    contribution: ExtensionRuntimeContribution,
  ): void {
    if (contribution.tools) {
      for (const tool of contribution.tools) {
        const name = tool.definition.function.name;
        if (this.dependencies.isReservedToolName?.(name)) {
          throw new Error(
            `Tool '${name}' from extension '${extensionId}' uses a name reserved by the app.`,
          );
        }
        const existing = this.toolIndex.get(name);
        if (existing && existing.extensionId !== extensionId) {
          throw new Error(
            `Tool '${name}' from extension '${extensionId}' conflicts with extension '${existing.extensionId}'.`,
          );
        }
      }
    }

    if (contribution.services) {
      for (const service of contribution.services) {
        const key = getServiceKey(extensionId, service.name);
        const existing = this.serviceIndex.get(key);
        if (existing && existing.extensionId !== extensionId) {
          throw new Error(
            `Service '${service.name}' from extension '${extensionId}' conflicts with extension '${existing.extensionId}'.`,
          );
        }
      }
    }

    if (contribution.stateChannels) {
      for (const channel of contribution.stateChannels) {
        const key = getChannelKey(channel.id);
        const existing = this.stateChannelIndex.get(key);
        if (existing && existing.extensionId !== extensionId) {
          throw new Error(
            `State channel '${channel.id}' conflicts with extension '${existing.extensionId}'. Channel IDs must be globally unique.`,
          );
        }
      }
    }

    if (contribution.slots) {
      for (const slot of contribution.slots) {
        const existing = this.slotIndex.get(slot.id);
        if (existing && existing.extensionId !== extensionId) {
          throw new Error(
            `Slot '${slot.id}' from extension '${extensionId}' conflicts with extension '${existing.extensionId}'.`,
          );
        }
      }
    }
  }

  private addContributionIndices(
    { id: extensionId, name }: RagdollExtension["manifest"],
    { instanceId }: ExtensionContext,
    contribution: ExtensionRuntimeContribution,
  ): void {
    if (contribution.tools) {
      for (const tool of contribution.tools) {
        const entry: ToolEntry = { extensionId, tool };
        const activity = tool.activity;
        if (activity !== false) {
          const slots = contribution.slots ?? [];
          const slot = activity?.slotId
            ? slots.find(({ id }) => id === activity.slotId)
            : slots.length === 1
              ? slots[0]
              : undefined;
          entry.activity = {
            label: activity?.label.trim() ?? `Using ${name}`,
            icon: slot?.icon ?? "star",
          };
        }
        this.toolIndex.set(tool.definition.function.name, entry);
      }
    }

    if (contribution.services) {
      for (const service of contribution.services) {
        const key = getServiceKey(extensionId, service.name);
        this.serviceIndex.set(key, { extensionId, definition: service });
      }
    }

    if (contribution.stateChannels) {
      for (const channel of contribution.stateChannels) {
        const key = getChannelKey(channel.id);
        this.stateChannelIndex.set(key, { extensionId, channel });
      }
    }

    if (contribution.slots) {
      for (const slot of contribution.slots) {
        this.slotIndex.set(slot.id, { extensionId, instanceId, slot });
      }
    }
  }

  private removeContributionIndices(
    extensionId: string,
    contribution: ExtensionRuntimeContribution,
  ): void {
    if (contribution.tools) {
      for (const tool of contribution.tools) {
        const name = tool.definition.function.name;
        this.toolIndex.delete(name);
      }
    }

    if (contribution.services) {
      for (const service of contribution.services) {
        const key = getServiceKey(extensionId, service.name);
        this.serviceIndex.delete(key);
      }
    }

    if (contribution.stateChannels) {
      for (const channel of contribution.stateChannels) {
        const key = getChannelKey(channel.id);
        this.stateChannelIndex.delete(key);
      }
    }

    if (contribution.slots) {
      for (const slot of contribution.slots) {
        this.slotIndex.delete(slot.id);
      }
    }
  }

  private async emitCapabilityEvents(
    type: "capability:registered" | "capability:removed",
    extensionId: string,
    capabilities: RegisteredExtension["capabilities"],
  ): Promise<void> {
    const timestamp = Date.now();
    const entries = [
      ...capabilities.tools.map((capabilityId) => ({
        capabilityId,
        capabilityType: "tool" as const,
      })),
      ...capabilities.services.map((capabilityId) => ({
        capabilityId,
        capabilityType: "service" as const,
      })),
      ...capabilities.stateChannels.map((capabilityId) => ({
        capabilityId,
        capabilityType: "stateChannel" as const,
      })),
      ...capabilities.slots.map((capabilityId) => ({
        capabilityId,
        capabilityType: "slot" as const,
      })),
      ...capabilities.views.map((capabilityId) => ({
        capabilityId,
        capabilityType: "view" as const,
      })),
      ...capabilities.references.map((capabilityId) => ({
        capabilityId,
        capabilityType: "reference" as const,
      })),
    ];

    for (const entry of entries) {
      // eslint-disable-next-line react-doctor/async-await-in-loop -- Subscribers observe capability registration/removal in declared order.
      await this.eventBus.emit({ type, extensionId, timestamp, ...entry });
    }
  }

  // ===========================================================================
  // Slot Accessors
  // ===========================================================================

  /**
   * Get all registered UI slots.
   */
  getSlots(): SlotEntry[] {
    return Array.from(this.slotIndex.values());
  }

  /**
   * Get a specific slot by ID.
   */
  getSlot(slotId: string): SlotEntry | undefined {
    return this.slotIndex.get(slotId);
  }

  /** Views and reference providers are unique within their extension. */
  getView(extensionId: string, viewId: string): ViewEntry | undefined {
    const view = this.extensions
      .get(extensionId)
      ?.contribution.views?.find(({ id }) => id === viewId);
    return view && { extensionId, view };
  }

  getReferenceProviders(): ReferenceEntry[] {
    return Array.from(this.extensions).flatMap(
      ([extensionId, { contribution }]) =>
        (contribution.references ?? []).map((provider) => ({
          extensionId,
          provider,
        })),
    );
  }

  /**
   * Check if a slot is registered.
   */
  hasSlot(slotId: string): boolean {
    return this.slotIndex.has(slotId);
  }
}

export interface ExtensionRegistryDependencies {
  now(): number;
  onListenerError(error: unknown): void;
  /** Names the host uses for its own tools. An extension cannot take them. */
  isReservedToolName?(name: string): boolean;
  deadlines?: Partial<ExtensionDeadlines>;
}

export function createRegistry(
  dependencies: ExtensionRegistryDependencies,
): ExtensionRegistry {
  return new ExtensionRegistry(dependencies);
}
