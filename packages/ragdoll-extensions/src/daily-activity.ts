import { z } from "zod";
import type { HostSignal } from "./host-context.js";
import { watchDeadline } from "./schedule.js";
import type { ExtensionHostEnvironment } from "./types/host-environment.js";
import type {
  ExtensionTool,
  ToolEffect,
  ToolExecutionContext,
  ToolParameterSchema,
  ToolResultView,
} from "./types.js";

export const skySchema = z.enum([
  "clear",
  "cloud",
  "rain",
  "storm",
  "snow",
  "fog",
]);
export type Sky = z.infer<typeof skySchema>;
export const dailySummarySchema = z.strictObject({
  title: z.string().min(1).max(60),
  detail: z.string().min(1).max(300),
  sky: skySchema.optional(),
  night: z.boolean().optional(),
});
export type DailySummary = Readonly<z.infer<typeof dailySummarySchema>>;
export const milestoneSchema = z.strictObject({
  id: z.string().min(1).max(160),
  kind: z.enum(["task", "focus", "review", "habit"]),
});
export type Milestone = Readonly<z.infer<typeof milestoneSchema>>;
export interface HostDailyActivity {
  publish?(summary: DailySummary | null): void;
  celebrate?(event: Milestone): Promise<void>;
  onMilestone?(receive: (event: Milestone) => Promise<void>): () => void;
  summaries?: HostSignal<readonly DailySummary[]>;
  sky?: HostSignal<Sky | undefined>;
}

/** Local civil dates remain stable across daylight saving transitions. */
export function localDay(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

/** Smaller steps back are routine corrections, not a new time of day. */
const CLOCK_DRIFT_MS = 60_000;

/**
 * Call `reconcile` each day at a local hour. A time that passed while the device
 * was asleep counts once, and a time zone or clock change moves the next one.
 */
export function watchLocalTime(
  host: ExtensionHostEnvironment,
  hour: number,
  reconcile: () => void,
) {
  let since = Date.now();
  const { stop } = watchDeadline(host, {
    next: () => {
      // A clock that was ahead must not hold back the days until it is right.
      if (since - Date.now() > CLOCK_DRIFT_MS) since = Date.now();
      const at = new Date(since);
      at.setHours(hour, 0, 0, 0);
      if (at.getTime() <= since) at.setDate(at.getDate() + 1);
      return at.getTime();
    },
    claim: async () => {
      since = Date.now();
      reconcile();
    },
  });
  return stop;
}

/** Keep runtime parsing and validation identical at the model boundary. */
export function validatedTool<T extends z.ZodType, R>(
  name: string,
  description: string,
  parameters: ToolParameterSchema,
  schema: T,
  execute: (args: z.output<T>, context: ToolExecutionContext) => Promise<R> | R,
  options: {
    effect?: ToolEffect;
    confirmation?: (args: z.output<T>) => string;
    /** Show the finished call in the conversation. */
    view?: (data: R, args: z.output<T>) => ToolResultView | undefined;
  } = {},
): ExtensionTool {
  const { effect, confirmation, view } = options;
  return {
    effect,
    ...(confirmation
      ? { confirmation: (args) => confirmation(schema.parse(args)) }
      : {}),
    definition: {
      type: "function",
      function: { name, description, parameters },
    },
    validate: (args) => {
      const result = schema.safeParse(args);
      return result.success
        ? { valid: true }
        : { valid: false, error: result.error.message, retryable: true };
    },
    handler: async (args, context) => {
      try {
        const input = schema.parse(args);
        const data = await execute(input, context);
        return { success: true, data, view: view?.(data, input) };
      } catch (error) {
        return {
          success: false,
          error:
            error instanceof Error
              ? error.message
              : "Unable to finish this action.",
          retryable: error instanceof z.ZodError,
        };
      }
    },
  };
}
