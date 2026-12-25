import { z } from "zod";
import { localDay } from "./daily-activity.js";
import {
  addDays,
  describeOccurrence,
  localDateSchema,
  localTimeSchema,
  occurrenceAfter,
  repeatSchema,
  type Repeat,
  type Schedule,
} from "./schedule.js";
import type { ToolInputRequest } from "./form.js";
import type { ConfigSchema } from "./types/config-schema.js";
import type { ToolInputAnswer, ToolPropertySchema } from "./types.js";

export const PAST_TIME_MESSAGE =
  "That time has already passed. Choose a later one.";

const WEEK_IN_MINUTES = 7 * 24 * 60;

export interface ScheduleArgs {
  inMinutes?: number;
  date?: string;
  time?: string;
  repeat?: "none" | Repeat;
}

/**
 * What the user has settled so far. Anything left out keeps its current value.
 * `inMinutes` stands for a date and time, and wins over them.
 */
export const scheduleArgsSchema: z.ZodObject<{
  inMinutes: z.ZodOptional<z.ZodInt>;
  date: z.ZodOptional<z.ZodISODate>;
  time: z.ZodOptional<z.ZodISOTime>;
  repeat: z.ZodOptional<
    z.ZodEnum<{
      readonly none: "none";
      readonly daily: "daily";
      readonly weekdays: "weekdays";
      readonly weekly: "weekly";
    }>
  >;
}> = z.strictObject({
  inMinutes: z.int().min(1).max(WEEK_IN_MINUTES).optional(),
  date: localDateSchema.optional(),
  time: localTimeSchema.optional(),
  repeat: z.enum(["none", ...repeatSchema.options]).optional(),
});

/** Describes `scheduleArgsSchema` to an agent. */
export const SCHEDULE_PROPERTIES: Record<string, ToolPropertySchema> = {
  inMinutes: {
    type: "number",
    minimum: 1,
    maximum: WEEK_IN_MINUTES,
    description:
      "Whole minutes, for a time counted from now, such as “in 20 minutes” (20) or “in two hours” (120). Lumen works out the clock time, so leave out date and time.",
  },
  date: {
    type: "string",
    description:
      "Local date as YYYY-MM-DD. Leave out for the next time the clock shows time.",
  },
  time: {
    type: "string",
    description:
      "Local 24-hour time as HH:MM. Leave out if the user didn’t give a time, and Lumen asks them. Never guess it.",
  },
  repeat: {
    type: "string",
    enum: scheduleArgsSchema.shape.repeat.unwrap().options,
    description:
      "How often to repeat. Weekly repeats on the weekday of date. Default: none.",
  },
};

export const REPEAT_LABELS: Record<Repeat, string> = {
  daily: "Daily",
  weekdays: "Weekdays",
  weekly: "Weekly",
};

/** A label such as “Tomorrow at 9:00 AM · Daily”, or “Due today at 9:00 AM”. */
export function describeSchedule(
  schedule: Schedule,
  now: number,
  prefix?: "Due" | "Missed",
): string {
  const when = describeOccurrence(schedule, now);
  const label = prefix
    ? `${prefix} ${when}`
    : when.charAt(0).toUpperCase() + when.slice(1);
  return schedule.repeat
    ? `${label} · ${REPEAT_LABELS[schedule.repeat]}`
    : label;
}

/** Turns a time counted from now into a date and time, to the nearest minute. */
function onTheClock(
  { inMinutes, ...args }: ScheduleArgs,
  now: number,
): ScheduleArgs {
  if (inMinutes === undefined) return args;
  const at = new Date((Math.round(now / 60_000) + inMinutes) * 60_000);
  const digits = (value: number) => String(value).padStart(2, "0");
  return {
    ...args,
    date: localDay(at),
    time: `${digits(at.getHours())}:${digits(at.getMinutes())}`,
  };
}

/**
 * Work out the first occurrence. Without a date, use the one already set or the
 * next time the clock shows `time`. Returns undefined when it has passed.
 */
export function planSchedule(
  { date, repeat, time }: ScheduleArgs & { time: string },
  current: Schedule | undefined,
  now: number,
): Schedule | undefined {
  const cadence =
    repeat === undefined
      ? current?.repeat
      : repeat === "none"
        ? undefined
        : repeat;
  const on = (day: string) =>
    occurrenceAfter(
      { date: day, time, ...(cadence ? { repeat: cadence } : {}) },
      now,
    );
  if (date) return on(date);
  const today = localDay(new Date(now));
  return (current && on(current.date)) ?? on(today) ?? on(addDays(today, 1));
}

/** Questions for whatever the user has yet to say, filled in with what they have. */
export function scheduleFields(draft: ScheduleArgs, now: number): ConfigSchema {
  const today = localDay(new Date(now));
  return {
    date: {
      type: "date",
      label: "Date",
      required: true,
      min: today,
      default: draft.date && draft.date > today ? draft.date : today,
    },
    time: {
      type: "time",
      label: "Time",
      required: true,
      ...(draft.time ? { default: draft.time } : {}),
    },
    repeat: {
      type: "select",
      label: "Repeat",
      required: true,
      default: draft.repeat ?? "none",
      options: [
        { value: "none", label: "Doesn’t repeat" },
        ...repeatSchema.options.map((value) => ({
          value,
          label: REPEAT_LABELS[value],
        })),
      ],
    },
  };
}

export type SettledSchedule =
  | { status: "settled"; schedule: Schedule }
  /** The user has yet to give a time that is still ahead. */
  | { status: "ask"; request: ToolInputRequest }
  /** The agent chose a time that has passed and can correct it. */
  | { status: "passed"; error: string };

/** Settle when something happens, asking the user for what is missing. */
export function settleSchedule(
  args: ScheduleArgs,
  current: Schedule | undefined,
  answer: ToolInputAnswer | undefined,
  { question, submitLabel }: { question: string; submitLabel: string },
  now: number,
): SettledSchedule {
  const wanted = {
    ...onTheClock(args, now),
    ...(answer ? scheduleArgsSchema.parse(answer.values) : {}),
  };
  const { time = current?.time } = wanted;
  const schedule = time && planSchedule({ ...wanted, time }, current, now);
  if (schedule) return { status: "settled", schedule };
  if (time && !answer) return { status: "passed", error: PAST_TIME_MESSAGE };
  return {
    status: "ask",
    request: {
      message: time ? PAST_TIME_MESSAGE : question,
      fields: scheduleFields(wanted, now),
      submitLabel,
    },
  };
}
