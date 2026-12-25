import {
  occurrenceAfter,
  scheduledAt,
  scheduleSchema,
  z,
  type Schedule,
} from "@vokality/ragdoll-extensions";

/**
 * When to bring a task back to the user. `schedule` holds the occurrence the
 * user has yet to deal with. It is `due` once announced, or `missed` if Lumen
 * could only announce it late.
 */
export interface TaskReminder {
  readonly schedule: Schedule;
  readonly state: "scheduled" | "due" | "missed";
}
export const taskReminderSchema: z.ZodType<TaskReminder> = z.strictObject({
  schedule: scheduleSchema,
  state: z.enum(["scheduled", "due", "missed"]),
});

/** The occurrence that has not been announced yet. */
export function upcomingOccurrence({
  schedule,
  state,
}: TaskReminder): Schedule | undefined {
  return state === "scheduled"
    ? schedule
    : occurrenceAfter(schedule, scheduledAt(schedule));
}
