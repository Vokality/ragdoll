import { z } from "zod";
import type { HostSignal } from "./host-context.js";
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

/** One alarm for the next local time, recalculated on wake and after each callback. */
export function watchLocalTime(
  host: ExtensionHostEnvironment,
  hour: number,
  reconcile: () => void,
) {
  const timers = host.timers;
  if (!timers) throw new Error("Host timers required");
  let cancel: (() => void) | undefined;
  let closed = false;
  function schedule() {
    if (closed || !timers) return;
    cancel?.();
    const now = new Date();
    const next = new Date(now);
    next.setHours(hour, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    const handle = timers.setTimeout(refresh, next.getTime() - now.getTime());
    cancel = () => timers.clearTimeout(handle);
  }
  function refresh() {
    if (closed) return;
    schedule();
    reconcile();
  }
  const stop = host.lifecycle?.subscribe((current, previous) => {
    if (current.wakeSequence !== previous.wakeSequence) refresh();
  });
  schedule();
  return () => {
    closed = true;
    cancel?.();
    stop?.();
  };
}

/** Keep runtime parsing and validation identical at the model boundary. */
export function validatedTool<T extends z.ZodType, R>(
  name: string,
  description: string,
  parameters: ToolParameterSchema,
  schema: T,
  execute: (
    args: z.output<T>,
    context: ToolExecutionContext,
  ) => Promise<R> | R,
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
