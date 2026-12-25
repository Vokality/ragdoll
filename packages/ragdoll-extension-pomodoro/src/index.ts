/**
 * Pomodoro Extension - Provides timer tools for focused work sessions.
 *
 * Tools:
 * - startPomodoro: Start a pomodoro timer session
 * - pausePomodoro: Pause the active pomodoro timer
 * - resetPomodoro: Reset/stop the pomodoro timer
 * - getPomodoroState: Get the current pomodoro timer state
 */

import {
  createExtension as defineExtension,
  z,
  type RagdollExtension,
} from "@vokality/ragdoll-extensions";
import type {
  ExtensionHostEnvironment,
  ExtensionRuntimeContribution,
  ExtensionStateChannel,
  ExtensionTool,
  ToolResult,
  ValidationResult,
} from "@vokality/ragdoll-extensions";
import {
  PomodoroManager,
  MAX_BREAK_MINUTES,
  MAX_SESSION_MINUTES,
  type PomodoroState,
  type PomodoroPhase,
  type PomodoroEvent,
  type PomodoroEventCallback,
} from "./pomodoro-manager.js";
import {
  createSlotState,
  type ItemStatus,
  type ListPanelItem,
  type PanelAction,
} from "@vokality/ragdoll-extensions/slots";

// =============================================================================
// Constants
// =============================================================================

export { MAX_BREAK_MINUTES, MAX_SESSION_MINUTES };

// Re-export types from pomodoro-manager
export type {
  PomodoroState,
  PomodoroPhase,
  PomodoroEvent,
  PomodoroEventCallback,
};
export { PomodoroManager };

// =============================================================================
// Tool Argument Types
// =============================================================================

export interface StartPomodoroArgs {
  sessionDuration?: number;
  breakDuration?: number;
}

// pausePomodoro, resetPomodoro, getPomodoroState have no arguments
export type PausePomodoroArgs = Record<string, never>;
export type ResetPomodoroArgs = Record<string, never>;
export type GetPomodoroStateArgs = Record<string, never>;

// =============================================================================
// State Types
// =============================================================================

export interface PomodoroStateData {
  state: PomodoroPhase;
  remainingTime: number;
  sessionDuration: number;
  breakDuration: number;
  isBreak: boolean;
  sessionsCompleted?: number;
}

// =============================================================================
// Handler Type
// =============================================================================

/**
 * Handler interface for pomodoro tool execution.
 * Consumers must provide this to actually control the timer.
 */
export interface PomodoroToolHandler {
  startPomodoro(args: StartPomodoroArgs): Promise<ToolResult> | ToolResult;
  pausePomodoro(args: PausePomodoroArgs): Promise<ToolResult> | ToolResult;
  resetPomodoro(args: ResetPomodoroArgs): Promise<ToolResult> | ToolResult;
  getPomodoroState(
    args: GetPomodoroStateArgs,
  ): Promise<ToolResult> | ToolResult;
}

// =============================================================================
// Validators
// =============================================================================

const minutes = (max: number) => z.number().int().min(1).max(max);
const startArgsSchema = z.strictObject({
  sessionDuration: minutes(MAX_SESSION_MINUTES).optional(),
  breakDuration: minutes(MAX_BREAK_MINUTES).optional(),
});
const noArgsSchema = z.strictObject({});

const START_ARGS_ERROR = `Use whole minutes: 1–${MAX_SESSION_MINUTES} for a session and 1–${MAX_BREAK_MINUTES} for a break.`;

function validateStartPomodoro(
  args: Record<string, unknown>,
): ValidationResult {
  const result = startArgsSchema.safeParse(args);
  return result.success
    ? { valid: true }
    : {
        valid: false,
        error: START_ARGS_ERROR,
        retryable: true,
      };
}

function validateNoArgs(args: Record<string, unknown>): ValidationResult {
  const result = noArgsSchema.safeParse(args);
  return result.success
    ? { valid: true }
    : {
        valid: false,
        error: result.error.message,
        retryable: true,
      };
}

// =============================================================================
// Tool Definitions
// =============================================================================

function createPomodoroTools(handler: PomodoroToolHandler): ExtensionTool[] {
  return [
    {
      definition: {
        type: "function",
        function: {
          name: "startPomodoro",
          description:
            "Start or resume a focus timer. To change a running or paused duration, reset first.",
          parameters: {
            type: "object",
            properties: {
              sessionDuration: {
                type: "number",
                minimum: 1,
                maximum: MAX_SESSION_MINUTES,
                description: "Session length in whole minutes",
              },
              breakDuration: {
                type: "number",
                minimum: 1,
                maximum: MAX_BREAK_MINUTES,
                description: "Break length in whole minutes",
              },
            },
            additionalProperties: false,
          },
        },
      },
      handler: (args, _ctx) => {
        const parsed = startArgsSchema.safeParse(args);
        if (!parsed.success) {
          return {
            success: false,
            error: START_ARGS_ERROR,
            retryable: true,
          };
        }
        return handler.startPomodoro(parsed.data);
      },
      validate: validateStartPomodoro,
    },
    {
      definition: {
        type: "function",
        function: {
          name: "pausePomodoro",
          description: "Pause the active pomodoro timer",
          parameters: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
        },
      },
      handler: (args, _ctx) => {
        const parsed = noArgsSchema.safeParse(args);
        if (!parsed.success) {
          return {
            success: false,
            error: parsed.error.message,
            retryable: true,
          };
        }
        return handler.pausePomodoro({});
      },
      validate: validateNoArgs,
    },
    {
      definition: {
        type: "function",
        function: {
          name: "resetPomodoro",
          description: "Reset/stop the pomodoro timer",
          parameters: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
        },
      },
      handler: (args, _ctx) => {
        const parsed = noArgsSchema.safeParse(args);
        if (!parsed.success) {
          return {
            success: false,
            error: parsed.error.message,
            retryable: true,
          };
        }
        return handler.resetPomodoro({});
      },
      validate: validateNoArgs,
    },
    {
      effect: "read",
      definition: {
        type: "function",
        function: {
          name: "getPomodoroState",
          description: "Get the current pomodoro timer state",
          parameters: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
        },
      },
      handler: (args, _ctx) => {
        const parsed = noArgsSchema.safeParse(args);
        if (!parsed.success) {
          return {
            success: false,
            error: parsed.error.message,
            retryable: true,
          };
        }
        return handler.getPomodoroState({});
      },
      validate: validateNoArgs,
    },
  ];
}

// =============================================================================
// Extension Factory
// =============================================================================

const DEFAULT_SESSION_DURATION = 30;
const DEFAULT_BREAK_DURATION = 5;

function mapPomodoroState(manager: PomodoroManager): PomodoroStateData {
  const state = manager.getState();
  return {
    state: state.phase,
    remainingTime: manager.getRemainingSeconds(),
    sessionDuration: manager.getSessionDurationMinutes(),
    breakDuration: manager.getBreakDurationMinutes(),
    isBreak: state.isBreak,
    sessionsCompleted: state.sessionsCompleted,
  } satisfies PomodoroStateData;
}

const DEFAULT_EXTENSION_ID = "pomodoro";
const REQUIRED_HOST_CAPABILITIES = [
  "conversationEvents",
  "logger",
  "timers",
] as const;

function createRuntime(
  host: ExtensionHostEnvironment,
): ExtensionRuntimeContribution {
  const conversationEvents = host.conversationEvents;
  const logger = host.logger;
  const timers = host.timers;
  if (!conversationEvents || !logger || !timers) {
    throw new Error(
      "Pomodoro requires conversationEvents, logger, and timers host capabilities",
    );
  }

  const manager = new PomodoroManager({
    sessionDurationMinutes: DEFAULT_SESSION_DURATION,
    breakDurationMinutes: DEFAULT_BREAK_DURATION,
    timers,
    logger,
    now: Date.now,
  });
  const stateListeners = new Set<(state: PomodoroStateData) => void>();

  const notify = (state: PomodoroStateData): void => {
    for (const listener of [...stateListeners]) {
      try {
        listener(state);
      } catch (error) {
        logger.warn("Pomodoro state channel listener failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  const publishTimerCompleted = (
    event: PomodoroEvent,
    completedPhase: "focus" | "break",
    nextPhase: "focus" | "break",
  ): void => {
    void conversationEvents
      .publish({
        type: "timer.completed",
        payload: {
          completedPhase,
          nextPhase,
          sessionsCompleted: event.state.sessionsCompleted,
          sessionDurationMinutes: manager.getSessionDurationMinutes(),
          breakDurationMinutes: manager.getBreakDurationMinutes(),
        },
        replacesPending: true,
        turnPolicy: event.superseded ? "record-only" : "start-turn",
        deduplicationKey: `${event.type}:${event.timestamp}`,
      })
      .catch((error: unknown) => {
        logger.error("Failed to publish timer completion", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
  };

  const reconcile = () => manager.sync();
  const unsubscribeResume = host.lifecycle
    ? host.lifecycle.subscribe((current, previous) => {
        if (current.wakeSequence !== previous.wakeSequence) reconcile();
      })
    : timers.onResume?.(reconcile);
  const unsubscribe = manager.onStateChange((event) => {
    const mapped = mapPomodoroState(manager);
    notify(mapped);
    if (event.type === "pomodoro:session-complete") {
      void host.dailyActivity
        ?.celebrate?.({ kind: "focus", id: String(event.timestamp) })
        .catch((error) =>
          logger.error("Could not record focus session", {
            error: String(error),
          }),
        );
      if (!event.superseded)
        host.notifications?.({
          title: "🍅 Focus session complete",
          body: "Great work! Enjoy your break.",
        });
      publishTimerCompleted(event, "focus", "break");
    } else if (event.type === "pomodoro:break-complete") {
      host.notifications?.({
        title: "🍅 Break over",
        body: "Ready for another session?",
      });
      publishTimerCompleted(event, "break", "focus");
    }
  });

  const handler: PomodoroToolHandler = {
    startPomodoro: ({ sessionDuration: sd, breakDuration: bd }) => {
      manager.sync();
      try {
        manager.start(sd, bd);
      } catch (error) {
        return {
          success: false,
          error:
            error instanceof Error ? error.message : "Unable to start timer",
          data: mapPomodoroState(manager),
        };
      }
      return { success: true, data: mapPomodoroState(manager) };
    },
    pausePomodoro: () => {
      manager.pause();
      return { success: true, data: mapPomodoroState(manager) };
    },
    resetPomodoro: () => {
      manager.reset();
      return { success: true, data: mapPomodoroState(manager) };
    },
    getPomodoroState: () => {
      manager.sync();
      return { success: true, data: mapPomodoroState(manager) };
    },
  };

  const stateChannel: ExtensionStateChannel<PomodoroStateData> = {
    id: `${DEFAULT_EXTENSION_ID}:state`,
    description: "Pomodoro timer state",
    getState: () => mapPomodoroState(manager),
    subscribe: (listener: (state: PomodoroStateData) => void) => {
      stateListeners.add(listener);
      listener(mapPomodoroState(manager));
      return () => stateListeners.delete(listener);
    },
  };

  const formatTime = (ms: number): string => {
    const totalSeconds = Math.ceil(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
  };

  const deriveSlotState = (state: PomodoroStateData) => {
    const {
      state: phase,
      remainingTime,
      isBreak,
      sessionsCompleted: completed = 0,
    } = state;
    const remainingMs = remainingTime * 1000;
    const badge =
      phase === "running" || phase === "paused"
        ? formatTime(remainingMs)
        : null;

    const items: ListPanelItem[] = [];

    const getPhaseLabel = (): string => {
      if (isBreak) {
        return phase === "running" ? "Break time" : "Break paused";
      }
      switch (phase) {
        case "running":
          return "Focus time";
        case "paused":
          return "Paused";
        case "idle":
          return "Ready to start";
        default:
          return "Timer";
      }
    };

    const getPhaseStatus = (): ItemStatus => {
      if (phase === "running") {
        return isBreak ? "success" : "active";
      }
      if (phase === "paused") {
        return "warning";
      }
      return "default";
    };

    items.push({
      id: "status",
      emphasis: "metric",
      ...(phase === "idle"
        ? {}
        : {
            progress: {
              current:
                (isBreak ? state.breakDuration : state.sessionDuration) * 60 -
                remainingTime,
              total:
                (isBreak ? state.breakDuration : state.sessionDuration) * 60,
              label: isBreak ? "Break elapsed" : "Focus elapsed",
            },
          }),
      label:
        phase !== "idle"
          ? formatTime(remainingMs)
          : `${manager.getSessionDurationMinutes()} min`,
      sublabel: phase !== "idle" ? "Remaining" : "Focus session",
      status: getPhaseStatus(),
    });

    if (completed > 0) {
      items.push({
        id: "sessions",
        label: `${completed} session${completed === 1 ? "" : "s"} completed`,
        status: "success",
      });
    }

    const actions: PanelAction[] = [];

    if (phase === "idle") {
      actions.push({
        id: "start",
        label: "Start Focus",
        variant: "primary",
        onClick: () => {
          manager.start();
        },
      });
    } else if (phase === "running") {
      actions.push({
        id: "pause",
        label: "Pause",
        variant: "secondary",
        onClick: () => {
          manager.pause();
        },
      });
      actions.push({
        id: "reset",
        label: "Reset",
        variant: "danger",
        onClick: () => {
          manager.reset();
        },
      });
    } else if (phase === "paused") {
      actions.push({
        id: "resume",
        label: "Resume",
        variant: "primary",
        onClick: () => {
          manager.start();
        },
      });
      actions.push({
        id: "reset",
        label: "Reset",
        variant: "danger",
        onClick: () => {
          manager.reset();
        },
      });
    }

    return {
      badge,
      visible: true,
      panel: {
        type: "list" as const,
        title: "Focus Timer",
        status: { label: getPhaseLabel(), tone: getPhaseStatus() },
        items,
        actions,
      },
    };
  };

  const slotState = createSlotState(
    deriveSlotState(mapPomodoroState(manager)),
    (error) => {
      logger.error("Pomodoro slot listener failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    },
  );
  const unsubscribeSlot = manager.onStateChange(() => {
    slotState.replaceState(deriveSlotState(mapPomodoroState(manager)));
  });

  return {
    tools: createPomodoroTools(handler),
    stateChannels: [stateChannel],
    slots: [
      {
        id: `${DEFAULT_EXTENSION_ID}.main`,
        label: "Timer",
        icon: "timer",
        priority: 90,
        suggestion: {
          label: "Help me focus",
          prompt: "Start a 30 minute focus timer for me.",
        },
        state: slotState,
      },
    ],
    dispose: () => {
      unsubscribe();
      unsubscribeResume?.();
      unsubscribeSlot();
      stateListeners.clear();
      manager.destroy();
    },
  };
}

/**
 * Create the pomodoro extension.
 */
export function createExtension(): RagdollExtension {
  return defineExtension({
    id: DEFAULT_EXTENSION_ID,
    name: "Pomodoro Timer",
    version: "0.4.1",
    description: "Pomodoro-style focus sessions and notifications",
    requiredCapabilities: REQUIRED_HOST_CAPABILITIES,
    optionalCapabilities: ["notifications", "lifecycle", "dailyActivity"],
    createRuntime: (host) => createRuntime(host),
  });
}
