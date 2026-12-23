import {
  SCHEDULE_PROPERTIES,
  scheduleArgsSchema,
  settleSchedule,
  type Schedule,
  type ScheduleArgs,
  type ToolDefinition,
  type ToolPropertySchema,
} from "@vokality/ragdoll-extensions";
import { z } from "zod";
import type { ToolActivity } from "../../shared/extensions.js";
import { scheduledActionSchema } from "../domain/scheduled-action.js";
import {
  submittedForm,
  type AgentToolCallOptions,
  type AgentToolOutcome,
} from "../domain/tool-outcome.js";
import type { AgentToolService } from "./agent-service.js";
import type { ScheduledActionService } from "./scheduled-action-service.js";

const NOT_SCHEDULED =
  "That action is no longer scheduled. Call lumen_list_scheduled_actions for the current ones.";

const { title, instructions } = scheduledActionSchema.shape;
const scheduleActionSchema = scheduleArgsSchema.extend({ title, instructions });
const changeActionSchema = scheduleActionSchema
  .partial()
  .extend({ actionId: z.uuid() });
const cancelActionSchema = z.strictObject({ actionId: z.uuid() });
const emptySchema = z.strictObject({});

const DETAILS: Record<string, ToolPropertySchema> = {
  title: {
    type: "string",
    maxLength: 80,
    description:
      "What the user sees in Settings and in the notification, such as “Check the flight price”.",
  },
  instructions: {
    type: "string",
    maxLength: 2000,
    description:
      "What to do, written so it still makes sense if this chat is cleared. Include names, links, numbers to compare with and what the user wants to hear back. Never ask for silence when something could not be checked: the user should hear about that.",
  },
  ...SCHEDULE_PROPERTIES,
};
const ACTION_ID: ToolPropertySchema = {
  type: "string",
  description: "An id returned by lumen_list_scheduled_actions.",
};

function tool(
  name: string,
  description: string,
  properties: Record<string, ToolPropertySchema> = {},
  required: string[] = [],
): ToolDefinition {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties,
        required,
        additionalProperties: false,
      },
    },
  };
}

const TOOLS: ToolDefinition[] = [
  tool(
    "lumen_schedule_action",
    "Schedule something you will do yourself later, once or repeatedly. At that time you do it without the user, post the result in the chat and notify them. You cannot delete anything or take a step that needs their approval then. If the request includes that, tell the user now that you will ask them when the time comes, instead of promising to do it.",
    DETAILS,
    ["title", "instructions"],
  ),
  tool(
    "lumen_change_scheduled_action",
    "Change what a scheduled action does or when. Details you leave out keep their current value.",
    { actionId: ACTION_ID, ...DETAILS },
    ["actionId"],
  ),
  tool(
    "lumen_list_scheduled_actions",
    "List what you are scheduled to do, soonest first.",
  ),
  tool(
    "lumen_cancel_scheduled_action",
    "Cancel a scheduled action, including any repeats.",
    { actionId: ACTION_ID },
    ["actionId"],
  ),
];
const OWN_TOOLS = new Set(TOOLS.map(({ function: { name } }) => name));

/** Lets Lumen plan its own work. Only the user's requests may change the plan. */
export class ScheduledActionToolService implements AgentToolService {
  constructor(
    private readonly delegate: AgentToolService,
    private readonly actions: ScheduledActionService,
  ) {}

  getTools(): readonly ToolDefinition[] {
    const tools = this.delegate.getTools();
    const conflict = tools.find((other) => OWN_TOOLS.has(other.function.name));
    if (conflict)
      throw new Error(
        `Extension tool '${conflict.function.name}' conflicts with an app tool.`,
      );
    return [...tools, ...TOOLS];
  }

  getToolsForExtension(extensionId: string): readonly ToolDefinition[] {
    return this.delegate.getToolsForExtension(extensionId);
  }

  getToolActivity(
    name: string,
    args: Record<string, unknown>,
  ): ToolActivity | undefined {
    return this.delegate.getToolActivity?.(name, args);
  }

  async executeTool(
    name: string,
    args: Record<string, unknown>,
    options: AgentToolCallOptions = {},
  ): Promise<AgentToolOutcome> {
    if (!OWN_TOOLS.has(name))
      return this.delegate.executeTool(name, args, options);
    if (options.background && name !== "lumen_list_scheduled_actions")
      return {
        success: false,
        error:
          "Scheduled actions change only when the user asks in the conversation.",
        retryable: false,
      };
    try {
      switch (name) {
        case "lumen_schedule_action":
          return await this.schedule(args, options);
        case "lumen_change_scheduled_action":
          return await this.change(args, options);
        case "lumen_cancel_scheduled_action": {
          const { actionId } = cancelActionSchema.parse(args);
          return (await this.actions.cancel(actionId))
            ? { success: true }
            : { success: false, error: NOT_SCHEDULED };
        }
        default:
          emptySchema.parse(args);
          return { success: true, data: await this.actions.list() };
      }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof z.ZodError
            ? z.prettifyError(error)
            : error instanceof Error
              ? error.message
              : String(error),
        retryable: error instanceof z.ZodError,
      };
    }
  }

  private schedule(
    args: Record<string, unknown>,
    options: AgentToolCallOptions,
  ): Promise<AgentToolOutcome> {
    const { title, instructions, ...when } = scheduleActionSchema.parse(args);
    return withSchedule(title, when, undefined, options, async (schedule) => {
      const { id } = await this.actions.add({ title, instructions, schedule });
      return this.saved(id);
    });
  }

  private async change(
    args: Record<string, unknown>,
    options: AgentToolCallOptions,
  ): Promise<AgentToolOutcome> {
    const { actionId, title, instructions, ...when } =
      changeActionSchema.parse(args);
    const current = await this.actions.find(actionId);
    if (!current) return { success: false, error: NOT_SCHEDULED };
    const next = {
      ...current,
      ...(title ? { title } : {}),
      ...(instructions ? { instructions } : {}),
    };
    const save = async (schedule: Schedule): Promise<AgentToolOutcome> =>
      (await this.actions.change({ ...next, schedule }))
        ? this.saved(actionId)
        : { success: false, error: NOT_SCHEDULED };
    // A new instruction alone must not move an action that is already due.
    return Object.keys(when).length
      ? withSchedule(next.title, when, current.schedule, options, save)
      : save(current.schedule);
  }

  /** What Settings now shows, so the reply can repeat the exact time. */
  private async saved(id: string): Promise<AgentToolOutcome> {
    const data = (await this.actions.list()).find((action) => action.id === id);
    return { success: true, data };
  }
}

/** Settle the time first, so a question is asked before anything changes. */
async function withSchedule(
  title: string,
  args: ScheduleArgs,
  current: Schedule | undefined,
  { exchanges }: AgentToolCallOptions,
  save: (schedule: Schedule) => Promise<AgentToolOutcome>,
): Promise<AgentToolOutcome> {
  const settled = settleSchedule(
    args,
    current,
    submittedForm(exchanges),
    {
      question: `When should I do “${title}”?`,
      submitLabel: "Schedule",
    },
    Date.now(),
  );
  switch (settled.status) {
    case "settled":
      return save(settled.schedule);
    case "ask": {
      const { message, fields, submitLabel } = settled.request;
      return {
        status: "input-required",
        success: false,
        request: { kind: "form", message, fields, submitLabel },
      };
    }
    case "passed":
      return { success: false, error: settled.error, retryable: true };
  }
}
