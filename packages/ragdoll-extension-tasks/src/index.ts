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
 * - listTasks: Get all tasks with their IDs, status, and text
 */

import {
  createExtension as defineExtension,
  createOperationQueue,
  matchReferences,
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
  ToolResult,
  ValidationResult,
} from "@vokality/ragdoll-extensions";
import {
  createSlotState,
  type ListPanelSection,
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
import {
  storedTaskSchema,
  taskStateSchema,
  validFocus,
} from "./task-state-schema.js";

// =============================================================================
// Constants
// =============================================================================

export const VALID_TASK_STATUSES = TASK_STATUSES;

// Re-export types from task-manager
export type { Task, TaskState, TaskStatus, TaskEvent, TaskEventCallback };
export { TaskManager };

// =============================================================================
// Tool Argument Types
// =============================================================================

export interface AddTaskArgs {
  text: string;
  status?: TaskStatus;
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
  };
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
    };
  }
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
          description: "Add a new task to the task list",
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
            },
            required: ["text"],
          },
        },
      },
      handler: (args, _ctx) => handler.addTask(parseAddTask(args)),
      validate: (args) => validateArguments(parseAddTask, args),
    },
    {
      definition: {
        type: "function",
        function: {
          name: "updateTaskStatus",
          description: "Update a task's status",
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
        handler.updateTaskStatus(parseUpdateTaskStatus(args)),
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
      handler: (args, _ctx) => handler.setActiveTask(parseTaskId(args)),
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
      handler: (args, _ctx) => handler.removeTask(parseTaskId(args)),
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
      definition: {
        type: "function",
        function: {
          name: "listTasks",
          description: "Get all tasks with their IDs, status, and text",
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

const DEFAULT_EXTENSION_ID = "tasks";
const DEFAULT_STORAGE_KEY = "state";
const REQUIRED_HOST_CAPABILITIES = ["storage", "logger"] as const;

function requireHostCapabilities(host: ExtensionHostEnvironment): {
  storage: HostStorageCapability;
  logger: HostLoggerCapability;
} {
  if (!host.storage || !host.logger) {
    throw new Error("Tasks requires host storage and logger capabilities");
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
    const open = tasks.filter((task) => task.status !== "done");
    const first = open.find((task) => task.id === activeTaskId) ?? open[0];
    host.dailyActivity?.publish?.(
      first
        ? {
            title: "Tasks",
            detail: (open.length + " open · " + first.text).slice(0, 300),
          }
        : null,
    );
  }
  publish(startingState);
  const stateListeners = new Set<(state: TaskState) => void>();

  const { enqueue, close } = createOperationQueue();
  // The live manager publishes only committed snapshots to observers.
  const mutate = <T>(operation: (draft: TaskManager) => T) =>
    enqueue(async () => {
      const previous = manager.getState();
      const draft = new TaskManager(previous, dependencies);
      const result = operation(draft);
      if (result === null || result === false) return result;
      const next = taskStateSchema.parse(draft.getState());
      await storage.write(DEFAULT_EXTENSION_ID, DEFAULT_STORAGE_KEY, next);
      const openIds = new Set(
        previous.tasks
          .filter((task) => task.status !== "done")
          .map((task) => task.id),
      );
      const completed = next.tasks.filter(
        (task) => task.status === "done" && openIds.has(task.id),
      );
      manager.loadState(next);
      publish(next);
      for (const task of completed)
        await host.dailyActivity?.celebrate?.({ kind: "task", id: task.id });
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

  const handler: TaskToolHandler = {
    addTask: async ({ text, status }) => {
      const task = await mutate((draft) => draft.addTask(text, status));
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
        return { success: false, error: "Choose an existing unfinished task." };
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
      const count = await mutate((draft) => draft.clearCompletedTasks());
      return { success: true, data: { cleared: count } };
    },

    clearAllTasks: async () => {
      const count = await mutate((draft) => draft.clearAllTasks());
      return { success: true, data: { cleared: count } };
    },

    listTasks: () => {
      const state = manager.getState();
      return { success: true, data: state };
    },

    describeTask: (taskId) =>
      manager.getState().tasks.find((task) => task.id === taskId)?.text,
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
          detail: STATUS_LABELS[task.status],
        })),
        query,
      );
    },
    read: (taskId) => {
      const task = manager
        .getState()
        .tasks.find((candidate) => candidate.id === taskId);
      if (!task) return null;
      const lines = [
        `Task ID: ${task.id}`,
        `Status: ${STATUS_LABELS[task.status]}`,
        ...(task.blockedReason ? [`Blocked by: ${task.blockedReason}`] : []),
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

  // Build UI slot state derived from manager state for generic hosts
  const deriveSlotState = (taskState: TaskState) => {
    const { tasks, activeTaskId } = taskState;
    const activeTasks = tasks.filter((t) => t.status !== "done");
    const completedTasks = tasks.filter((t) => t.status === "done");

    const sections: ListPanelSection[] = [];

    if (activeTasks.length > 0) {
      sections.push({
        id: "active",
        title: "Active",
        items: activeTasks.map((task) => ({
          id: task.id,
          label: task.text,
          sublabel: task.blockedReason,
          status:
            task.id === activeTaskId
              ? "active"
              : task.status === "blocked"
                ? "error"
                : "default",
          checkable: true,
          checked: false,
          onToggle: async () => {
            await mutate((draft) => draft.updateTaskStatus(task.id, "done"));
          },
          onClick: async () => {
            await mutate((draft) => draft.setActiveTask(task.id));
          },
        })),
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
              await mutate((draft) => draft.clearCompletedTasks());
            },
          },
        ],
      });
    }

    return {
      badge: activeTasks.length || null,
      visible: true,
      panel: {
        type: "list" as const,
        title: "Tasks",
        draft: { label: "Add task", prompt: "Add this task: " },
        emptyMessage: "No tasks yet. Ask Lumen to add one.",
        sections,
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
  const unsubscribeSlot = manager.onStateChange((event) => {
    slotState.replaceState(deriveSlotState(event.state));
  });

  return {
    tools: createTaskTools(handler),
    references: [references],
    stateChannels: [stateChannel],
    slots: [
      {
        id: `${DEFAULT_EXTENSION_ID}.main`,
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
    optionalCapabilities: ["dailyActivity"],
    createRuntime: (host) => createRuntime(host),
  });
}
