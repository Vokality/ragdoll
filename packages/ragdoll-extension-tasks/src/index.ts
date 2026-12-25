/**
 * Tasks Extension - Provides task management tools.
 *
 * Tools:
 * - addTask: Add a new task to the task list
 * - updateTaskStatus: Update a task's status
 * - setActiveTask: Set a task as the currently active task
 * - removeTask: Remove a task from the list
 * - completeActiveTask: Mark the currently active task as done
 * - clearCompletedTasks: Remove all completed tasks
 * - clearAllTasks: Remove all tasks
 * - setTaskReminder: Set or change when to remind the user about a task
 * - removeTaskReminder: Stop reminding the user about a task
 * - listTasks: Get all tasks with their IDs, status, text and reminders
 */

import {
  createExtension as defineExtension,
  createOperationQueue,
  describeSchedule,
  localDay,
  matchReferences,
  PAST_TIME_MESSAGE,
  planSchedule,
  SCHEDULE_PROPERTIES,
  scheduleArgsSchema,
  scheduledAt,
  scheduleFields,
  settleSchedule,
  watchDeadline,
  watchLocalTime,
  z,
  type RagdollExtension,
} from "@vokality/ragdoll-extensions";
import type {
  ExtensionHostEnvironment,
  ExtensionReferenceProvider,
  ExtensionRuntimeContribution,
  ExtensionStateChannel,
  ExtensionTool,
  HostLoggerCapability,
  HostStorageCapability,
  Schedule,
  ScheduleArgs,
  ToolInputAnswer,
  ToolResult,
  ValidationResult,
} from "@vokality/ragdoll-extensions";
import {
  createSlotState,
  type ListPanelItem,
  type ListPanelSection,
  type SlotState,
} from "@vokality/ragdoll-extensions/slots";
import {
  TaskManager,
  TASK_STATUSES,
  type Task,
  type TaskState,
  type TaskStatus,
  type TaskEvent,
  type TaskEventCallback,
} from "./task-manager.js";
import type { TaskReminder } from "./task-reminder.js";
import {
  storedTaskSchema,
  taskStateSchema,
  validFocus,
} from "./task-state-schema.js";

// =============================================================================
// Constants
// =============================================================================

export const VALID_TASK_STATUSES: readonly TaskStatus[] = TASK_STATUSES;

// Re-export types from task-manager
export type { Task, TaskState, TaskStatus, TaskEvent, TaskEventCallback };
export type { TaskReminder };
export { TaskManager };

// =============================================================================
// Tool Argument Types
// =============================================================================

export interface AddTaskArgs {
  text: string;
  status?: TaskStatus;
  reminder?: ScheduleArgs;
}

export interface SetTaskReminderArgs {
  taskId: string;
  reminder: ScheduleArgs;
}

export interface UpdateTaskStatusArgs {
  taskId: string;
  status: TaskStatus;
  blockedReason?: string;
}

export interface SetActiveTaskArgs {
  taskId: string;
}

export interface RemoveTaskArgs {
  taskId: string;
}

// No-argument tools
export type CompleteActiveTaskArgs = Record<string, never>;
export type ClearCompletedTasksArgs = Record<string, never>;
export type ClearAllTasksArgs = Record<string, never>;
export type ListTasksArgs = Record<string, never>;

// =============================================================================
// Handler Type
// =============================================================================

/**
 * Handler interface for task tool execution.
 * Consumers must provide this to actually manage tasks.
 */
export interface TaskToolHandler {
  addTask(args: AddTaskArgs): Promise<ToolResult> | ToolResult;
  setTaskReminder(
    args: SetTaskReminderArgs,
    answer?: ToolInputAnswer,
  ): Promise<ToolResult> | ToolResult;
  removeTaskReminder(args: SetActiveTaskArgs): Promise<ToolResult> | ToolResult;
  updateTaskStatus(
    args: UpdateTaskStatusArgs,
  ): Promise<ToolResult> | ToolResult;
  setActiveTask(args: SetActiveTaskArgs): Promise<ToolResult> | ToolResult;
  removeTask(args: RemoveTaskArgs): Promise<ToolResult> | ToolResult;
  completeActiveTask(
    args: CompleteActiveTaskArgs,
  ): Promise<ToolResult> | ToolResult;
  clearCompletedTasks(
    args: ClearCompletedTasksArgs,
  ): Promise<ToolResult> | ToolResult;
  clearAllTasks(args: ClearAllTasksArgs): Promise<ToolResult> | ToolResult;
  listTasks(args: ListTasksArgs): Promise<ToolResult> | ToolResult;
  /** Names a task when asking the user to confirm removing it. */
  describeTask(taskId: string): string | undefined;
}

// =============================================================================
// Validators
// =============================================================================

function parseTaskStatus(value: unknown): TaskStatus {
  const status = VALID_TASK_STATUSES.find((candidate) => candidate === value);
  if (!status) {
    throw new Error(
      `Invalid status '${String(value)}'. Valid: ${VALID_TASK_STATUSES.join(", ")}`,
    );
  }
  return status;
}

function parseAddTask(args: Record<string, unknown>): AddTaskArgs {
  if (!args.text || typeof args.text !== "string") {
    throw new Error("text is required and must be a string");
  }
  if (args.text.trim().length === 0) throw new Error("text cannot be empty");
  return {
    text: args.text,
    status:
      args.status === undefined ? undefined : parseTaskStatus(args.status),
    reminder:
      args.reminder === undefined ? undefined : parseReminder(args.reminder),
  };
}

function parseReminder(value: unknown): ScheduleArgs {
  const result = scheduleArgsSchema.safeParse(value);
  if (!result.success)
    throw new Error(`Invalid reminder: ${z.prettifyError(result.error)}`);
  return result.data;
}

function parseSetTaskReminder(
  args: Record<string, unknown>,
): SetTaskReminderArgs {
  const { taskId } = parseTaskId(args);
  const { taskId: _taskId, ...reminder } = args;
  return { taskId, reminder: parseReminder(reminder) };
}

function parseTaskId(args: Record<string, unknown>): SetActiveTaskArgs {
  if (!args.taskId || typeof args.taskId !== "string") {
    throw new Error("taskId is required and must be a string");
  }
  return { taskId: args.taskId };
}

function parseUpdateTaskStatus(
  args: Record<string, unknown>,
): UpdateTaskStatusArgs {
  const { taskId } = parseTaskId(args);
  if (!args.status || typeof args.status !== "string") {
    throw new Error("status is required and must be a string");
  }
  const status = parseTaskStatus(args.status);
  if (
    args.blockedReason !== undefined &&
    typeof args.blockedReason !== "string"
  ) {
    throw new Error("blockedReason must be a string");
  }
  return { taskId, status, blockedReason: args.blockedReason };
}

function validateArguments<T>(
  parse: (args: Record<string, unknown>) => T,
  args: Record<string, unknown>,
): ValidationResult {
  try {
    parse(args);
    return { valid: true };
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : String(error),
      retryable: true,
    };
  }
}

function runParsed<T>(
  parse: (args: Record<string, unknown>) => T,
  args: Record<string, unknown>,
  execute: (parsed: T) => Promise<ToolResult> | ToolResult,
): Promise<ToolResult> | ToolResult {
  let parsed: T;
  try {
    parsed = parse(args);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
      retryable: true,
    };
  }
  return execute(parsed);
}

function validateNoArgs(): ValidationResult {
  return { valid: true };
}

// =============================================================================
// Tool Definitions
// =============================================================================

function createTaskTools(handler: TaskToolHandler): ExtensionTool[] {
  return [
    {
      definition: {
        type: "function",
        function: {
          name: "addTask",
          description:
            "Add a new task to the task list. Include reminder when the user asks to be reminded, not when they only say they need to remember or do something.",
          parameters: {
            type: "object",
            properties: {
              text: {
                type: "string",
                description: "The task description",
              },
              status: {
                type: "string",
                enum: VALID_TASK_STATUSES,
                description: "Initial status (default: todo)",
              },
              reminder: {
                type: "object",
                description:
                  "When to notify the user. If they gave no time, leave this out and call setTaskReminder with the new task’s ID, which asks them.",
                properties: SCHEDULE_PROPERTIES,
                additionalProperties: false,
              },
            },
            required: ["text"],
          },
        },
      },
      handler: (args, _ctx) =>
        runParsed(parseAddTask, args, (parsed) => handler.addTask(parsed)),
      validate: (args) => validateArguments(parseAddTask, args),
    },
    {
      definition: {
        type: "function",
        function: {
          name: "setTaskReminder",
          description:
            "Set, change or postpone the reminder on an unfinished task. Details you leave out keep their current value. If the task has no reminder and you leave out the time, the user is asked for it.",
          parameters: {
            type: "object",
            properties: {
              taskId: {
                type: "string",
                description: "The task ID to remind the user about",
              },
              ...SCHEDULE_PROPERTIES,
            },
            required: ["taskId"],
          },
        },
      },
      handler: (args, { input }) =>
        runParsed(parseSetTaskReminder, args, (parsed) =>
          handler.setTaskReminder(parsed, input),
        ),
      validate: (args) => validateArguments(parseSetTaskReminder, args),
    },
    {
      definition: {
        type: "function",
        function: {
          name: "removeTaskReminder",
          description:
            "Stop reminding the user about a task, including any repeats, and keep the task",
          parameters: {
            type: "object",
            properties: {
              taskId: {
                type: "string",
                description: "The task ID to stop reminding the user about",
              },
            },
            required: ["taskId"],
          },
        },
      },
      handler: (args, _ctx) =>
        runParsed(parseTaskId, args, (parsed) =>
          handler.removeTaskReminder(parsed),
        ),
      validate: (args) => validateArguments(parseTaskId, args),
    },
    {
      definition: {
        type: "function",
        function: {
          name: "updateTaskStatus",
          description:
            "Update a task's status. Finishing a repeating task moves it to its next date, so it returns as todo.",
          parameters: {
            type: "object",
            properties: {
              taskId: {
                type: "string",
                description: "The task ID to update",
              },
              status: {
                type: "string",
                enum: VALID_TASK_STATUSES,
                description: "New status",
              },
              blockedReason: {
                type: "string",
                description:
                  "Reason for blocking (only when status is blocked)",
              },
            },
            required: ["taskId", "status"],
          },
        },
      },
      handler: (args, _ctx) =>
        runParsed(parseUpdateTaskStatus, args, (parsed) =>
          handler.updateTaskStatus(parsed),
        ),
      validate: (args) => validateArguments(parseUpdateTaskStatus, args),
    },
    {
      definition: {
        type: "function",
        function: {
          name: "setActiveTask",
          description: "Set a task as the currently active (in_progress) task",
          parameters: {
            type: "object",
            properties: {
              taskId: {
                type: "string",
                description: "The task ID to make active",
              },
            },
            required: ["taskId"],
          },
        },
      },
      handler: (args, _ctx) =>
        runParsed(parseTaskId, args, (parsed) => handler.setActiveTask(parsed)),
      validate: (args) => validateArguments(parseTaskId, args),
    },
    {
      effect: "destructive",
      confirmation: (args) => {
        const text = handler.describeTask(parseTaskId(args).taskId);
        return text ? `Remove the task “${text}”?` : "Remove this task?";
      },
      definition: {
        type: "function",
        function: {
          name: "removeTask",
          description: "Remove a task from the list",
          parameters: {
            type: "object",
            properties: {
              taskId: {
                type: "string",
                description: "The task ID to remove",
              },
            },
            required: ["taskId"],
          },
        },
      },
      handler: (args, _ctx) =>
        runParsed(parseTaskId, args, (parsed) => handler.removeTask(parsed)),
      validate: (args) => validateArguments(parseTaskId, args),
    },
    {
      definition: {
        type: "function",
        function: {
          name: "completeActiveTask",
          description: "Mark the currently active task as done",
          parameters: {
            type: "object",
            properties: {},
          },
        },
      },
      handler: (_args, _ctx) => handler.completeActiveTask({}),
      validate: validateNoArgs,
    },
    {
      effect: "destructive",
      confirmation: () => "Remove every completed task?",
      definition: {
        type: "function",
        function: {
          name: "clearCompletedTasks",
          description: "Remove all completed tasks from the list",
          parameters: {
            type: "object",
            properties: {},
          },
        },
      },
      handler: (_args, _ctx) => handler.clearCompletedTasks({}),
      validate: validateNoArgs,
    },
    {
      effect: "destructive",
      confirmation: () => "Remove every task, including unfinished ones?",
      definition: {
        type: "function",
        function: {
          name: "clearAllTasks",
          description: "Remove all tasks from the list",
          parameters: {
            type: "object",
            properties: {},
          },
        },
      },
      handler: (_args, _ctx) => handler.clearAllTasks({}),
      validate: validateNoArgs,
    },
    {
      effect: "read",
      definition: {
        type: "function",
        function: {
          name: "listTasks",
          description:
            "Get all tasks with their IDs, status, text and reminders. A reminder is scheduled, due, or missed when Lumen could only announce it late.",
          parameters: {
            type: "object",
            properties: {},
          },
        },
      },
      handler: (_args, _ctx) => handler.listTasks({}),
      validate: validateNoArgs,
    },
  ];
}

// =============================================================================
// Extension Factory
// =============================================================================

const DEFAULT_TASK_STATE: TaskState = {
  tasks: [],
  activeTaskId: null,
  isExpanded: false,
};

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};

const NO_OPEN_TASK = "Choose an existing unfinished task.";
const ASK_FOR_TIME =
  "The task is saved without a reminder, because no time was given. Now call setTaskReminder with this ID and the details the user did give. It asks them for the time.";
const DEFAULT_EXTENSION_ID = "tasks";
const SLOT_ID = `${DEFAULT_EXTENSION_ID}.main`;
const DEFAULT_STORAGE_KEY = "state";
const REQUIRED_HOST_CAPABILITIES = ["storage", "logger", "timers"] as const;
const OPTIONAL_HOST_CAPABILITIES = [
  "dailyActivity",
  "lifecycle",
  "notifications",
] as const;

function requireHostCapabilities(host: ExtensionHostEnvironment): {
  storage: HostStorageCapability;
  logger: HostLoggerCapability;
} {
  if (!host.storage || !host.logger || !host.timers) {
    throw new Error(
      "Tasks requires host storage, logger and timers capabilities",
    );
  }
  return { storage: host.storage, logger: host.logger };
}

async function loadTaskState(
  storage: HostStorageCapability,
): Promise<TaskState> {
  const stored = await storage.read(DEFAULT_EXTENSION_ID, DEFAULT_STORAGE_KEY);
  if (stored === undefined) return DEFAULT_TASK_STATE;
  const state = storedTaskSchema.parse(stored);
  if (!validFocus(state)) {
    const repaired = taskStateSchema.parse({ ...state, activeTaskId: null });
    await storage.write(DEFAULT_EXTENSION_ID, DEFAULT_STORAGE_KEY, repaired);
    return repaired;
  }
  return taskStateSchema.parse(state);
}

/** A repeat that is finished until a later day. */
function isWaiting({ status, reminder }: Task, now: number): boolean {
  return (
    status === "todo" &&
    reminder?.state === "scheduled" &&
    reminder.schedule.repeat !== undefined &&
    reminder.schedule.date > localDay(new Date(now))
  );
}

function isDue({ status, reminder }: Task): boolean {
  return (
    status !== "done" &&
    reminder !== undefined &&
    reminder.state !== "scheduled"
  );
}

function bySchedule(first: Task, second: Task): number {
  const at = ({ reminder }: Task) =>
    reminder ? scheduledAt(reminder.schedule) : Infinity;
  return at(first) - at(second);
}

function describeReminder({ schedule, state }: TaskReminder, now: number) {
  const prefix = {
    scheduled: undefined,
    due: "Due",
    missed: "Missed",
  } as const;
  return describeSchedule(schedule, now, prefix[state]);
}

async function createRuntime(
  host: ExtensionHostEnvironment,
): Promise<ExtensionRuntimeContribution> {
  const { storage, logger } = requireHostCapabilities(host);
  const startingState = await loadTaskState(storage);

  const dependencies = {
    createId: () => globalThis.crypto.randomUUID(),
    now: Date.now,
    onListenerError: (error: unknown) => {
      logger.error("Task event listener failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    },
  };
  const manager = new TaskManager(startingState, dependencies);
  function publish({ tasks, activeTaskId }: TaskState) {
    const now = Date.now();
    const today = localDay(new Date(now));
    const open = tasks.filter(
      (task) => task.status !== "done" && !isWaiting(task, now),
    );
    const timed = open.filter((task) => task.reminder).sort(bySchedule);
    const first =
      timed.find(isDue) ??
      open.find((task) => task.id === activeTaskId) ??
      timed.find((task) => task.reminder?.schedule.date === today) ??
      open[0];
    const detail = first && [
      `${open.length} open`,
      first.text.slice(0, 200),
      ...(first.reminder ? [describeReminder(first.reminder, now)] : []),
    ];
    host.dailyActivity?.publish?.(
      detail
        ? { title: "Tasks", detail: detail.join(" · ").slice(0, 300) }
        : null,
    );
  }
  publish(startingState);
  const stateListeners = new Set<(state: TaskState) => void>();

  /** Completed tasks that can be put back until the list changes again. */
  let cleared: readonly Task[] = [];
  const { enqueue, close } = createOperationQueue();
  // The live manager publishes only committed snapshots to observers.
  const mutate = <T>(operation: (draft: TaskManager) => T) =>
    enqueue(async () => {
      const draft = new TaskManager(manager.getState(), dependencies);
      const completed: Task[] = [];
      draft.onStateChange(({ type, task }) => {
        if (type === "task:completed" && task) completed.push(task);
      });
      const result = operation(draft);
      if (result === null || result === false) return result;
      const next = taskStateSchema.parse(draft.getState());
      await storage.write(DEFAULT_EXTENSION_ID, DEFAULT_STORAGE_KEY, next);
      cleared = [];
      manager.loadState(next);
      publish(next);
      deadlines.refresh();
      for (const { id, reminder } of completed)
        await host.dailyActivity?.celebrate?.({
          kind: "task",
          // Each time a repeating task is finished counts once.
          id: reminder?.schedule.repeat
            ? `${id}:${reminder.schedule.date}`
            : id,
        });
      return result;
    });

  const unsubscribeManager = manager.onStateChange((event) => {
    for (const listener of stateListeners) {
      try {
        listener(event.state);
      } catch (error) {
        logger.warn(`[${DEFAULT_EXTENSION_ID}] State channel listener error`, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  });

  /** Settle the time first, so a question is asked before anything changes. */
  async function withSchedule(
    text: string,
    args: ScheduleArgs,
    current: Schedule | undefined,
    answer: ToolInputAnswer | undefined,
    save: (schedule: Schedule) => Promise<ToolResult>,
  ): Promise<ToolResult> {
    const settled = settleSchedule(
      args,
      current,
      answer,
      {
        question: `When should I remind you about “${text.trim().slice(0, 300)}”?`,
        submitLabel: "Set reminder",
      },
      Date.now(),
    );
    switch (settled.status) {
      case "settled":
        return save(settled.schedule);
      case "ask":
        return { success: false, inputRequired: settled.request };
      case "passed":
        return { success: false, error: settled.error, retryable: true };
    }
  }

  const findTask = (taskId: string) =>
    manager.getState().tasks.find((task) => task.id === taskId);

  const handler: TaskToolHandler = {
    addTask: async ({ text, status, reminder }) => {
      const add = (schedule?: Schedule) =>
        mutate((draft) => draft.addTask(text, status, schedule));
      if (!reminder) return { success: true, data: await add() };
      // Save the task before asking for a time, so skipping that question
      // never loses it.
      if (reminder.time === undefined && reminder.inMinutes === undefined)
        return {
          success: true,
          data: { ...(await add()), nextStep: ASK_FOR_TIME },
        };
      return withSchedule(
        text,
        reminder,
        undefined,
        undefined,
        async (schedule) => ({ success: true, data: await add(schedule) }),
      );
    },

    setTaskReminder: async ({ taskId, reminder }, answer) => {
      const missing = { success: false, error: NO_OPEN_TASK } as const;
      const task = findTask(taskId);
      if (!task || task.status === "done") return missing;
      return withSchedule(
        task.text,
        reminder,
        task.reminder?.schedule,
        answer,
        async (schedule) => {
          const data = await mutate((draft) =>
            draft.setReminder(taskId, schedule),
          );
          return data ? { success: true, data } : missing;
        },
      );
    },

    removeTaskReminder: async ({ taskId }) => {
      const task = await mutate((draft) => draft.setReminder(taskId, null));
      if (!task) return { success: false, error: NO_OPEN_TASK };
      return { success: true, data: task };
    },

    updateTaskStatus: async ({ taskId, status, blockedReason }) => {
      const task = await mutate((draft) =>
        draft.updateTaskStatus(taskId, status, blockedReason),
      );
      if (!task) {
        return { success: false, error: `Task not found: ${taskId}` };
      }
      return { success: true, data: task };
    },

    setActiveTask: async ({ taskId }) => {
      const task = await mutate((draft) => draft.setActiveTask(taskId));
      if (!task) {
        return { success: false, error: NO_OPEN_TASK };
      }
      return { success: true, data: task };
    },

    removeTask: async ({ taskId }) => {
      const removed = await mutate((draft) => draft.removeTask(taskId));
      if (!removed) {
        return { success: false, error: `Task not found: ${taskId}` };
      }
      return { success: true };
    },

    completeActiveTask: async () => {
      const task = await mutate((draft) => draft.completeActiveTask());
      if (!task) {
        return { success: false, error: "No active task to complete" };
      }
      return { success: true, data: task };
    },

    clearCompletedTasks: async () => {
      return { success: true, data: { cleared: await clearCompleted() } };
    },

    clearAllTasks: async () => {
      const count = await mutate((draft) => draft.clearAllTasks());
      return { success: true, data: { cleared: count } };
    },

    listTasks: () => {
      const state = manager.getState();
      return { success: true, data: state };
    },

    describeTask: (taskId) => findTask(taskId)?.text,
  };

  const references: ExtensionReferenceProvider = {
    id: "tasks",
    label: "Tasks",
    icon: "checklist",
    search: (query) => {
      const { tasks } = manager.getState();
      const open = tasks.filter((task) => task.status !== "done");
      const done = tasks.filter((task) => task.status === "done");
      return matchReferences(
        [...open, ...done].map((task) => ({
          id: task.id,
          title: task.text,
          detail:
            task.reminder && task.status !== "done"
              ? describeReminder(task.reminder, Date.now())
              : STATUS_LABELS[task.status],
        })),
        query,
      );
    },
    read: (taskId) => {
      const task = findTask(taskId);
      if (!task) return null;
      const lines = [
        `Task ID: ${task.id}`,
        `Status: ${STATUS_LABELS[task.status]}`,
        ...(task.blockedReason ? [`Blocked by: ${task.blockedReason}`] : []),
        ...(task.reminder && task.status !== "done"
          ? [`Reminder: ${describeReminder(task.reminder, Date.now())}`]
          : []),
        `Task: ${task.text}`,
      ];
      return { title: task.text, text: lines.join("\n") };
    },
  };

  const stateChannel: ExtensionStateChannel<TaskState> = {
    id: `${DEFAULT_EXTENSION_ID}:state`,
    description: "Live task state stream",
    getState: () => manager.getState(),
    subscribe: (listener: (state: TaskState) => void) => {
      stateListeners.add(listener);
      listener(manager.getState());
      return () => stateListeners.delete(listener);
    },
  };

  /** The task whose reminder is open on the card. */
  let selectedTaskId: string | undefined;

  function select(taskId: string | undefined) {
    selectedTaskId = taskId;
    render();
  }

  async function clearCompleted(): Promise<number> {
    const tasks = await mutate((draft) => draft.clearCompletedTasks());
    cleared = tasks;
    render();
    return tasks.length;
  }

  function reminderCard({ id, text, reminder }: Task): SlotState["panel"] {
    const schedule = reminder?.schedule;
    return {
      type: "form",
      title: "Reminder",
      ...(reminder
        ? {
            status: {
              label: describeReminder(reminder, Date.now()),
              tone: reminder.state === "scheduled" ? "default" : "warning",
            },
          }
        : {}),
      formId: ["reminder", id, schedule?.date, schedule?.time].join(":"),
      message: text,
      fields: scheduleFields(schedule ?? {}, Date.now()),
      submitLabel: "Save",
      onSubmit: async (values) => {
        const { time, ...rest } = scheduleArgsSchema.parse(values);
        const next =
          time && planSchedule({ ...rest, time }, undefined, Date.now());
        if (!next) throw new Error(PAST_TIME_MESSAGE);
        if (!(await mutate((draft) => draft.setReminder(id, next))))
          throw new Error(NO_OPEN_TASK);
        select(undefined);
      },
      actions: [
        { id: "back", label: "Back", onClick: () => select(undefined) },
        ...(manager.getActiveTaskId() === id
          ? []
          : [
              {
                id: `start:${id}`,
                label: "Start task",
                onClick: async () => {
                  await mutate((draft) => draft.setActiveTask(id));
                  select(undefined);
                },
              },
            ]),
        ...(reminder
          ? [
              {
                id: `forget:${id}`,
                label: "Turn off",
                onClick: async () => {
                  await mutate((draft) => draft.setReminder(id, null));
                  select(undefined);
                },
              },
            ]
          : []),
      ],
    };
  }

  // Build UI slot state derived from manager state for generic hosts
  const deriveSlotState = (taskState: TaskState): SlotState => {
    const { tasks, activeTaskId } = taskState;
    const now = Date.now();
    const unfinished = tasks.filter((task) => task.status !== "done");
    const waiting = unfinished.filter((task) => isWaiting(task, now));
    const openTasks = unfinished.filter((task) => !isWaiting(task, now));
    const dueTasks = openTasks.filter(isDue);
    const activeTasks = openTasks.filter((task) => !isDue(task));
    const completedTasks = tasks.filter((t) => t.status === "done");
    const badge = openTasks.length || null;

    const selected = unfinished.find((task) => task.id === selectedTaskId);
    if (selected)
      return { badge, visible: true, panel: reminderCard(selected) };

    const row = (task: Task): ListPanelItem => ({
      id: task.id,
      label: task.text,
      sublabel:
        [
          task.reminder && describeReminder(task.reminder, now),
          task.blockedReason,
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      status: isDue(task)
        ? "warning"
        : task.id === activeTaskId
          ? "active"
          : task.status === "blocked"
            ? "error"
            : "default",
      onClick: () => select(task.id),
    });
    const openRow = (task: Task): ListPanelItem => ({
      ...row(task),
      checkable: true,
      checked: false,
      onToggle: async () => {
        await mutate((draft) => draft.updateTaskStatus(task.id, "done"));
      },
    });

    const sections: ListPanelSection[] = [];

    if (dueTasks.length > 0) {
      sections.push({
        id: "due",
        title: "Due",
        items: dueTasks.sort(bySchedule).map(openRow),
      });
    }

    if (activeTasks.length > 0) {
      sections.push({
        id: "active",
        title: "Active",
        items: activeTasks.map(openRow),
      });
    }

    if (waiting.length > 0) {
      sections.push({
        id: "later",
        title: "Later",
        items: waiting.sort(bySchedule).map(row),
        collapsible: true,
      });
    }

    if (completedTasks.length > 0) {
      sections.push({
        id: "completed",
        title: "Completed",
        items: completedTasks.map((task) => ({
          id: task.id,
          label: task.text,
          status: "success",
          checkable: true,
          checked: true,
          onToggle: async () => {
            await mutate((draft) => draft.updateTaskStatus(task.id, "todo"));
          },
        })),
        collapsible: true,
        defaultCollapsed: activeTasks.length > 3,
        actions: [
          {
            id: "clear-completed",
            label: "Clear all",
            onClick: async () => {
              await clearCompleted();
            },
          },
        ],
      });
    }

    return {
      badge,
      visible: true,
      panel: {
        type: "list",
        title: "Tasks",
        draft: { label: "Add task", prompt: "Add this task: " },
        emptyMessage: "No tasks yet. Ask Lumen to add one.",
        sections,
        ...(cleared.length > 0
          ? {
              status: {
                label:
                  cleared.length === 1
                    ? "Cleared 1 completed task"
                    : `Cleared ${cleared.length} completed tasks`,
              },
              actions: [
                {
                  id: "restore-completed",
                  label: "Undo",
                  onClick: async () => {
                    await mutate((draft) => draft.restoreTasks(cleared));
                  },
                },
              ],
            }
          : {}),
      },
    };
  };

  const slotState = createSlotState(
    deriveSlotState(manager.getState()),
    (error) => {
      logger.error("Task slot listener failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    },
  );
  function render() {
    slotState.replaceState(deriveSlotState(manager.getState()));
  }
  const unsubscribeSlot = manager.onStateChange(render);

  function announce(tasks: Task[]) {
    const now = Date.now();
    const notify = (title: string, body: string) =>
      host.notifications?.({ title, body, slotId: SLOT_ID });
    const missed = tasks.filter((task) => task.reminder?.state === "missed");
    // After time away, one notification covers everything that was missed.
    if (missed.length > 1)
      notify(
        `${missed.length} missed reminders`,
        missed
          .map((task) => task.text)
          .join(", ")
          .slice(0, 300),
      );
    for (const task of tasks) {
      if (!task.reminder || (missed.length > 1 && missed.includes(task)))
        continue;
      notify(task.text.slice(0, 200), describeReminder(task.reminder, now));
    }
  }

  const deadlines = watchDeadline(host, {
    next: () => manager.nextReminderAt(),
    claim: async () => {
      const claimed = await mutate((draft) => {
        const tasks = draft.claimReminders();
        return tasks.length ? tasks : null;
      });
      if (!claimed) return;
      // The notification opens this card, so show the list with what is due.
      select(undefined);
      announce(claimed);
    },
  });
  // “Today” and “tomorrow” go out of date overnight.
  const stopMidnight = watchLocalTime(host, 0, () => {
    render();
    publish(manager.getState());
  });

  return {
    tools: createTaskTools(handler),
    references: [references],
    stateChannels: [stateChannel],
    slots: [
      {
        id: SLOT_ID,
        label: "Tasks",
        icon: "checklist",
        priority: 100,
        suggestion: {
          label: "Plan my day",
          prompt:
            "Help me plan my day. Show my tasks and help me pick a priority.",
        },
        state: slotState,
      },
    ],
    dispose: () => {
      deadlines.stop();
      stopMidnight();
      unsubscribeManager();
      unsubscribeSlot();
      stateListeners.clear();
      manager.removeAllListeners();
      return close();
    },
  };
}

/**
 * Create the tasks extension.
 */
export function createExtension(): RagdollExtension {
  return defineExtension({
    id: DEFAULT_EXTENSION_ID,
    name: "Task Manager",
    version: "0.1.0",
    description: "Keep track of tasks and mark them complete",
    requiredCapabilities: REQUIRED_HOST_CAPABILITIES,
    optionalCapabilities: OPTIONAL_HOST_CAPABILITIES,
    createRuntime: (host) => createRuntime(host),
  });
}
