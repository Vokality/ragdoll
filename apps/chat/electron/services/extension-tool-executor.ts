import {
  approvalDetails,
  readableLabel,
  withoutGeneratedIds,
} from "../domain/approval-details.js";
import { conversationViewSourceSchema } from "../domain/conversation.js";
import {
  isApproved,
  submittedForm,
  type AgentToolCallOptions,
  type AgentToolOutcome,
} from "../domain/tool-outcome.js";
import type { ExtensionRegistry } from "@vokality/ragdoll-extensions";
import type { ServiceLogger } from "./service-logger.js";

type RegistryToolResult = Awaited<ReturnType<ExtensionRegistry["executeTool"]>>;
type PlainToolResult = Omit<RegistryToolResult, "view" | "inputRequired">;
type ToolView = NonNullable<RegistryToolResult["view"]>;

export interface ExtensionToolExecutionContext {
  registry: ExtensionRegistry;
  isAlwaysAllowed: (extensionId: string) => boolean;
  logger: ServiceLogger;
}

export async function executeExtensionTool(
  context: ExtensionToolExecutionContext,
  toolName: string,
  args: Record<string, unknown>,
  options: AgentToolCallOptions = {},
): Promise<AgentToolOutcome> {
  const { registry, logger } = context;
  const owner = registry.getToolOwner(toolName);
  const approval = await approvalOutcome(
    context,
    owner,
    toolName,
    args,
    options,
  );
  if (approval) return approval;

  const { view, inputRequired, ...result } = await registry.executeTool(
    toolName,
    args,
    {
      signal: options.signal,
      reportProgress: options.onProgress,
      input: submittedForm(options.exchanges),
    },
  );
  if (inputRequired) {
    const { state, ...form } = inputRequired;
    return {
      status: "input-required",
      success: false,
      request: { kind: "form", ...form },
      state,
    };
  }
  if (!result.success && owner?.effect === "read")
    return { ...result, noEffect: true };
  if (!view || !owner) return result;
  return attachToolView(registry, logger, owner.extensionId, toolName, result, view);
}

async function approvalOutcome(
  { registry, isAlwaysAllowed }: ExtensionToolExecutionContext,
  owner: ReturnType<ExtensionRegistry["getToolOwner"]>,
  toolName: string,
  args: Record<string, unknown>,
  { exchanges, background }: AgentToolCallOptions,
): Promise<AgentToolOutcome | null> {
  if (
    owner?.effect !== "destructive" ||
    isApproved(exchanges) ||
    (!background && isAlwaysAllowed(owner.extensionId)) ||
    // Let invalid calls fail during execution instead of asking about them.
    !(await registry.validateTool(toolName, args)).valid
  ) {
    return null;
  }
  const confirmation = await registry.getToolConfirmation(toolName, args);
  return {
    status: "input-required",
    success: false,
    request: {
      kind: "approval",
      message:
        confirmation ??
        `Allow ${owner.extensionName} to run “${readableLabel(toolName)}”?`,
      details: approvalDetails(confirmation ? withoutGeneratedIds(args) : args),
      canRemember: false,
    },
  };
}

function attachToolView(
  registry: ExtensionRegistry,
  logger: ServiceLogger,
  extensionId: string,
  toolName: string,
  result: PlainToolResult,
  view: ToolView,
): AgentToolOutcome {
  const definition = registry.getView(extensionId, view.id)?.view;
  if (!definition) {
    logger.warn(
      `[${extensionId}]`,
      `Tool '${toolName}' returned unknown view '${view.id}'`,
    );
    return result;
  }
  const source = conversationViewSourceSchema.safeParse({
    type: "extension",
    extensionId,
    viewId: view.id,
    icon: definition.icon,
    params: view.params,
  });
  // The action already happened. A view Lumen cannot save must not undo it.
  if (!source.success) {
    logger.warn(
      `[${extensionId}]`,
      `Tool '${toolName}' returned a view Lumen cannot save`,
      source.error,
    );
    return result;
  }
  return {
    ...result,
    view: { label: definition.label, source: source.data },
  };
}
