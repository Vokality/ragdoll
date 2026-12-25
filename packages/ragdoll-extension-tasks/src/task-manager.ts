/**
 * TaskManager - Manages task state in the main process.
 *
 * This provides the actual implementation for task operations,
 * storing state and emitting events when changes occur.
 */

import {
  isLate,
  latestOccurrence,
  occurrenceAfter,
  scheduledAt,
  type Schedule,
} from "@vokality/ragdoll-extensions";
import { upcomingOccurrence, type TaskReminder } from "./task-reminder.js";

// =============================================================================
// Types
// =============================================================================

export const TASK_STATUSES = [
  "todo",
  "in_progress",
  "blocked",
  "done",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Task {
  id: string;
  text: string;
  status: TaskStatus;
  createdAt: number;
  blockedReason?: string;
  reminder?: TaskReminder;
}

export interface TaskState {
  tasks: Task[];
  activeTaskId: string | null;
  isExpanded: boolean;
}

export type TaskEventType =
  | "task:added"
  | "task:updated"
  /** Carries the task as it was finished, before a repeat moves it on. */
  | "task:completed"
  | "task:removed"
  | "task:active-changed"
  | "tasks:cleared"
  | "state:changed";

export interface TaskEvent {
  type: TaskEventType;
  task?: Task;
  taskId?: string;
  state: TaskState;
  timestamp: number;
}

export type TaskEventCallback = (event: TaskEvent) => void;
export type TaskListenerErrorHandler = (error: unknown) => void;

export interface TaskManagerDependencies {
  createId(): string;
  now(): number;
  onListenerError: TaskListenerErrorHandler;
}

// =============================================================================
// TaskManager
// =============================================================================

/**
 * Manages task state with event emission for state changes.
 */
export class TaskManager {
  private tasks: Map<string, Task> = new Map();
  private activeTaskId: string | null = null;
  private isExpanded: boolean = false;
  private listeners: Set<TaskEventCallback> = new Set();
  private readonly dependencies: TaskManagerDependencies;

  constructor(initialState: TaskState, dependencies: TaskManagerDependencies) {
    this.dependencies = dependencies;
    this.loadState(initialState);
  }

  // ===========================================================================
  // State Management
  // ===========================================================================

  /**
   * Load state from a serialized TaskState object.
   */
  loadState(state: TaskState): void {
    this.tasks.clear();
    for (const task of state.tasks) {
      this.tasks.set(task.id, { ...task });
    }
    const active = state.activeTaskId
      ? this.tasks.get(state.activeTaskId)
      : undefined;
    this.activeTaskId = active && active.status !== "done" ? active.id : null;
    this.isExpanded = state.isExpanded;
    this.emit("state:changed");
  }

  /**
   * Get the current state as a serializable object.
   */
  getState(): TaskState {
    return {
      tasks: Array.from(this.tasks.values(), (task) => ({ ...task })),
      activeTaskId: this.activeTaskId,
      isExpanded: this.isExpanded,
    };
  }

  /**
   * Get all tasks.
   */
  getTasks(): Task[] {
    return Array.from(this.tasks.values(), (task) => ({ ...task }));
  }

  /**
   * Get a task by ID.
   */
  getTask(taskId: string): Task | undefined {
    return this.tasks.get(taskId);
  }

  /**
   * Get the currently active task.
   */
  getActiveTask(): Task | undefined {
    if (!this.activeTaskId) return undefined;
    return this.tasks.get(this.activeTaskId);
  }

  /**
   * Get the active task ID.
   */
  getActiveTaskId(): string | null {
    return this.activeTaskId;
  }

  // ===========================================================================
  // Task Operations
  // ===========================================================================

  /**
   * Add a new task.
   */
  addTask(
    text: string,
    status: TaskStatus = "todo",
    schedule?: Schedule,
  ): Task {
    const task: Task = {
      id: this.dependencies.createId(),
      text: text.trim(),
      status,
      createdAt: this.dependencies.now(),
      ...(schedule ? { reminder: { schedule, state: "scheduled" } } : {}),
    };

    this.tasks.set(task.id, task);
    this.emit("task:added", task);

    return task;
  }

  /**
   * Update a task's status. Finishing a repeating task moves it to its next
   * occurrence instead.
   */
  updateTaskStatus(
    taskId: string,
    status: TaskStatus,
    blockedReason?: string,
  ): Task | null {
    const task = this.tasks.get(taskId);
    if (!task) return null;

    const finished = status === "done" && task.status !== "done";
    const next = finished ? this.afterFinishing(task) : undefined;
    const updatedTask: Task = {
      ...task,
      status: next ? "todo" : status,
      blockedReason: status === "blocked" ? blockedReason : undefined,
      ...(next ? { reminder: next } : {}),
    };
    if (task.status === "done" && status !== "done")
      Object.assign(updatedTask, this.afterReopening(task));

    this.tasks.set(taskId, updatedTask);
    if (finished) this.emit("task:completed", task);

    // If completing the active task, clear active
    if (status === "done" && this.activeTaskId === taskId) {
      this.activeTaskId = null;
    }

    this.emit("task:updated", updatedTask);

    return updatedTask;
  }

  private afterFinishing({ reminder }: Task): TaskReminder | undefined {
    if (!reminder) return undefined;
    const { schedule } = reminder;
    const next = occurrenceAfter(
      schedule,
      Math.max(this.dependencies.now(), scheduledAt(schedule)),
    );
    return next && { schedule: next, state: "scheduled" };
  }

  /** A time that passed while the task was done is due, not a new alert. */
  private afterReopening({ reminder }: Task): Pick<Task, "reminder"> {
    return reminder?.state === "scheduled" &&
      scheduledAt(reminder.schedule) <= this.dependencies.now()
      ? { reminder: { ...reminder, state: "due" } }
      : {};
  }

  /**
   * Set, change or remove the reminder on an unfinished task.
   */
  setReminder(taskId: string, schedule: Schedule | null): Task | null {
    const task = this.tasks.get(taskId);
    if (!task || task.status === "done") return null;
    const { reminder: _previous, ...rest } = task;
    const updatedTask: Task = schedule
      ? { ...rest, reminder: { schedule, state: "scheduled" } }
      : rest;
    this.tasks.set(taskId, updatedTask);
    this.emit("task:updated", updatedTask);
    return updatedTask;
  }

  /**
   * When the next reminder needs announcing.
   */
  nextReminderAt(): number | undefined {
    let earliest: number | undefined;
    for (const { status, reminder } of this.tasks.values()) {
      const upcoming =
        status !== "done" && reminder && upcomingOccurrence(reminder);
      if (!upcoming) continue;
      const at = scheduledAt(upcoming);
      if (earliest === undefined || at < earliest) earliest = at;
    }
    return earliest;
  }

  /**
   * Mark every reminder that has come due and return those tasks. Repeats that
   * passed unseen count once.
   */
  claimReminders(): Task[] {
    const now = this.dependencies.now();
    const claimed: Task[] = [];
    for (const task of this.tasks.values()) {
      const upcoming =
        task.status !== "done" &&
        task.reminder &&
        upcomingOccurrence(task.reminder);
      const schedule = upcoming && latestOccurrence(upcoming, now);
      if (!schedule) continue;
      const state = isLate(schedule, now) ? "missed" : "due";
      const updatedTask: Task = { ...task, reminder: { schedule, state } };
      this.tasks.set(task.id, updatedTask);
      this.emit("task:updated", updatedTask);
      claimed.push(updatedTask);
    }
    return claimed;
  }

  /**
   * Set the active task.
   */
  setActiveTask(taskId: string): Task | null {
    const task = this.tasks.get(taskId);
    if (!task || task.status === "done") return null;

    // Also set status to in_progress if it was todo
    let updated = task;
    if (task.status === "todo") {
      updated = { ...task, status: "in_progress" };
      this.tasks.set(taskId, updated);
    }

    const previousActiveId = this.activeTaskId;
    this.activeTaskId = taskId;

    if (previousActiveId !== taskId) {
      this.emit("task:active-changed", { ...updated });
    }

    return { ...updated };
  }

  /**
   * Remove a task.
   */
  removeTask(taskId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;

    this.tasks.delete(taskId);

    // Clear active if it was this task
    if (this.activeTaskId === taskId) {
      this.activeTaskId = null;
    }

    this.emit("task:removed", task);

    return true;
  }

  /**
   * Complete the currently active task.
   */
  completeActiveTask(): Task | null {
    if (!this.activeTaskId) return null;

    const task = this.updateTaskStatus(this.activeTaskId, "done");
    this.activeTaskId = null;

    return task;
  }

  /**
   * Clear all completed tasks and return them.
   */
  clearCompletedTasks(): Task[] {
    const completed = this.getTasks().filter((task) => task.status === "done");

    for (const { id } of completed) {
      this.tasks.delete(id);
      if (this.activeTaskId === id) this.activeTaskId = null;
    }

    if (completed.length > 0) {
      this.emit("tasks:cleared");
    }

    return completed;
  }

  /**
   * Put cleared tasks back.
   */
  restoreTasks(tasks: readonly Task[]): void {
    for (const task of tasks) this.tasks.set(task.id, { ...task });
    this.emit("state:changed");
  }

  /**
   * Clear all tasks.
   */
  clearAllTasks(): number {
    const count = this.tasks.size;
    this.tasks.clear();
    this.activeTaskId = null;

    if (count > 0) {
      this.emit("tasks:cleared");
    }

    return count;
  }

  /**
   * Find a task by text (case-insensitive partial match).
   */
  findTaskByText(searchText: string): Task | undefined {
    const needle = searchText.toLowerCase().trim();
    for (const task of this.tasks.values()) {
      if (task.text.toLowerCase().includes(needle)) {
        return task;
      }
    }
    return undefined;
  }

  /**
   * Find or create a task, then set it as active.
   */
  findOrCreateAndStart(text: string): Task {
    let task = this.findTaskByText(text);

    if (!task || task.status === "done") {
      task = this.addTask(text, "in_progress");
    }

    this.setActiveTask(task.id);

    return task;
  }

  // ===========================================================================
  // Event System
  // ===========================================================================

  /**
   * Subscribe to task events.
   */
  onStateChange(callback: TaskEventCallback): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  /**
   * Emit an event to all listeners.
   */
  private emit(type: TaskEventType, task?: Task): void {
    const event: TaskEvent = {
      type,
      task,
      taskId: task?.id,
      state: this.getState(),
      timestamp: this.dependencies.now(),
    };

    for (const callback of this.listeners) {
      try {
        callback(event);
      } catch (error) {
        this.dependencies.onListenerError(error);
      }
    }
  }

  /**
   * Remove all listeners.
   */
  removeAllListeners(): void {
    this.listeners.clear();
  }

  /**
   * Get statistics about tasks.
   */
  getStats(): {
    total: number;
    todo: number;
    inProgress: number;
    blocked: number;
    done: number;
  } {
    let todo = 0;
    let inProgress = 0;
    let blocked = 0;
    let done = 0;

    for (const task of this.tasks.values()) {
      switch (task.status) {
        case "todo":
          todo++;
          break;
        case "in_progress":
          inProgress++;
          break;
        case "blocked":
          blocked++;
          break;
        case "done":
          done++;
          break;
      }
    }

    return {
      total: this.tasks.size,
      todo,
      inProgress,
      blocked,
      done,
    };
  }
}
