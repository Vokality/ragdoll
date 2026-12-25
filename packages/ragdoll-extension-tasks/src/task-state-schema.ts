import { z } from "@vokality/ragdoll-extensions";
import { TASK_STATUSES, type TaskState } from "./task-manager.js";
import { taskReminderSchema } from "./task-reminder.js";

export const storedTaskSchema: z.ZodType<TaskState> = z.object({
  tasks: z.array(
    z.object({
      id: z.string().min(1),
      text: z.string().min(1),
      status: z.enum(TASK_STATUSES),
      createdAt: z.number(),
      blockedReason: z.string().optional(),
      reminder: taskReminderSchema.optional(),
    }),
  ),
  activeTaskId: z.string().min(1).nullable(),
  isExpanded: z.boolean(),
});
export function validFocus(state: TaskState): boolean {
  return (
    state.activeTaskId === null ||
    state.tasks.some(
      (task) => task.id === state.activeTaskId && task.status !== "done",
    )
  );
}

export const taskStateSchema: z.ZodType<TaskState> =
  storedTaskSchema.superRefine((state, context) => {
    const ids = new Set(state.tasks.map((task) => task.id));
    if (ids.size !== state.tasks.length) {
      context.addIssue({
        code: "custom",
        message: "Stored task IDs must be unique",
        path: ["tasks"],
      });
    }
    if (!validFocus(state)) {
      context.addIssue({
        code: "custom",
        message: "Active task must reference a stored task",
        path: ["activeTaskId"],
      });
    }
  });
