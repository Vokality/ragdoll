/**
 * Tic-tac-toe extension — playable board slot + agent tools + conversation events.
 *
 * Tools:
 * - tic_tac_toe_start: Start a new game
 * - tic_tac_toe_place: Place the agent's mark
 * - tic_tac_toe_place_for_user: Place the user's mark where they asked
 * - tic_tac_toe_get_board: Get the current GameSnapshot
 */

import {
  createExtension as defineExtension,
  createOperationQueue,
  type ExtensionHostEnvironment,
  type ExtensionRuntimeContribution,
  type ExtensionTool,
  type JsonObject,
  type RagdollExtension,
  type ToolResult,
  type ValidationResult,
} from "@vokality/ragdoll-extensions";
import {
  createSlotState,
  type GridPanelCell,
  type GridPanelResult,
  type PanelAction,
  type SlotState,
} from "@vokality/ragdoll-extensions/slots";
import {
  GameManager,
  winningLine,
  type GameSnapshot,
  type Mark,
  type Player,
} from "./game-manager.js";

export type {
  BoardMove,
  GameEvent,
  GameEventCallback,
  GameSnapshot,
  GameStatus,
  LegalMove,
  Mark,
  MoveErrorCode,
  MoveFailure,
  MoveResult,
  Player,
} from "./game-manager.js";
export { GameManager } from "./game-manager.js";

const DEFAULT_EXTENSION_ID = "tic-tac-toe";
const REQUIRED_HOST_CAPABILITIES = ["conversationEvents", "logger"] as const;

export interface StartGameArgs {
  userMark?: Mark;
  firstPlayer?: Player;
}

export interface PlaceMarkArgs {
  gameId: string;
  moveIndex: number;
  row: number;
  col: number;
}

export type GetBoardArgs = Record<string, never>;

export interface TicTacToeToolHandler {
  start(args: StartGameArgs): ToolResult | Promise<ToolResult>;
  place(args: PlaceMarkArgs): ToolResult | Promise<ToolResult>;
  placeForUser(args: PlaceMarkArgs): ToolResult | Promise<ToolResult>;
  getBoard(args: GetBoardArgs): ToolResult;
}

function toEventPayload(snapshot: GameSnapshot): JsonObject {
  return {
    gameId: snapshot.gameId,
    board: snapshot.board,
    userMark: snapshot.userMark,
    agentMark: snapshot.agentMark,
    currentPlayer: snapshot.currentPlayer,
    legalMoves: snapshot.legalMoves.map((move) => ({
      row: move.row,
      col: move.col,
    })),
    lastMove: snapshot.lastMove
      ? {
          player: snapshot.lastMove.player,
          row: snapshot.lastMove.row,
          col: snapshot.lastMove.col,
          mark: snapshot.lastMove.mark,
        }
      : null,
    status: snapshot.status,
    winner: snapshot.winner,
    moveIndex: snapshot.moveIndex,
  };
}

type ParsedArguments<T> =
  | { valid: true; args: T }
  | { valid: false; error: string; retryable?: boolean };

function validationResult<T>(result: ParsedArguments<T>): ValidationResult {
  return result.valid ? { valid: true } : result;
}

function parseStartArgs(
  args: Record<string, unknown>,
): ParsedArguments<StartGameArgs> {
  for (const key of Object.keys(args)) {
    if (key !== "userMark" && key !== "firstPlayer") {
      return {
        valid: false,
        error: `Unexpected argument: ${key}`,
        retryable: true,
      };
    }
  }
  if (
    args.userMark !== undefined &&
    args.userMark !== "X" &&
    args.userMark !== "O"
  ) {
    return { valid: false, error: "userMark must be X or O", retryable: true };
  }
  if (
    args.firstPlayer !== undefined &&
    args.firstPlayer !== "user" &&
    args.firstPlayer !== "agent"
  ) {
    return {
      valid: false,
      error: "firstPlayer must be user or agent",
      retryable: true,
    };
  }
  return {
    valid: true,
    args: { userMark: args.userMark, firstPlayer: args.firstPlayer },
  };
}

function parsePlaceArgs(
  args: Record<string, unknown>,
): ParsedArguments<PlaceMarkArgs> {
  if (
    typeof args.row !== "number" ||
    typeof args.col !== "number" ||
    !Number.isInteger(args.row) ||
    !Number.isInteger(args.col)
  ) {
    return {
      valid: false,
      error: "row and col must be integers",
      retryable: true,
    };
  }
  if (args.row < 0 || args.row > 2 || args.col < 0 || args.col > 2) {
    return {
      valid: false,
      error: "row and col must be in 0..2",
      retryable: true,
    };
  }
  const { gameId, moveIndex } = args;
  if (
    typeof gameId !== "string" ||
    !gameId.trim() ||
    typeof moveIndex !== "number" ||
    !Number.isInteger(moveIndex) ||
    moveIndex < 0 ||
    moveIndex > 8
  ) {
    return {
      valid: false,
      error: "Use the gameId and moveIndex from the triggering board.",
      retryable: true,
    };
  }
  return {
    valid: true,
    args: { row: args.row, col: args.col, gameId, moveIndex },
  };
}

function placeTool(
  name: string,
  description: string,
  place: (args: PlaceMarkArgs) => ToolResult | Promise<ToolResult>,
): ExtensionTool {
  return {
    definition: {
      type: "function",
      function: {
        name,
        description,
        parameters: {
          type: "object",
          properties: {
            gameId: {
              type: "string",
              description: "Game identifier from the board",
            },
            moveIndex: {
              type: "number",
              minimum: 0,
              maximum: 8,
              description: "Current moveIndex before placing this mark",
            },
            row: {
              type: "number",
              description: "Row index 0..2, from the top",
              minimum: 0,
              maximum: 2,
            },
            col: {
              type: "number",
              description: "Column index 0..2, from the left",
              minimum: 0,
              maximum: 2,
            },
          },
          required: ["row", "col", "gameId", "moveIndex"],
          additionalProperties: false,
        },
      },
    },
    validate: (args) => validationResult(parsePlaceArgs(args)),
    handler: (args) => {
      const parsed = parsePlaceArgs(args);
      return parsed.valid
        ? place(parsed.args)
        : {
            success: false,
            error: parsed.error,
            retryable: parsed.retryable,
          };
    },
  };
}

export function createTicTacToeTools(
  handler: TicTacToeToolHandler,
): ExtensionTool[] {
  return [
    {
      definition: {
        type: "function",
        function: {
          name: "tic_tac_toe_start",
          description:
            "Start a new tic-tac-toe game against the user. Returns a GameSnapshot including legalMoves when it is the agent's turn.",
          parameters: {
            type: "object",
            properties: {
              userMark: {
                type: "string",
                enum: ["X", "O"],
                description: "Mark for the user (default X)",
              },
              firstPlayer: {
                type: "string",
                enum: ["user", "agent"],
                description: "Who moves first (default user)",
              },
            },
            additionalProperties: false,
          },
        },
      },
      validate: (args) => validationResult(parseStartArgs(args)),
      handler: (args) => {
        const parsed = parseStartArgs(args);
        return parsed.valid
          ? handler.start(parsed.args)
          : {
              success: false,
              error: parsed.error,
              retryable: parsed.retryable,
            };
      },
    },
    placeTool(
      "tic_tac_toe_place",
      "Place the agent's mark at row/col (0-2). Copy gameId and moveIndex from the triggering event or board. Use legalMoves. Never transfer a move to another turn.",
      (args) => handler.place(args),
    ),
    placeTool(
      "tic_tac_toe_place_for_user",
      "Place the user's mark on the square they named in chat, such as “top left” (row 0, col 0) or “the middle” (row 1, col 1). Only play a square the user chose. Then make your own move with tic_tac_toe_place.",
      (args) => handler.placeForUser(args),
    ),
    {
      effect: "read",
      definition: {
        type: "function",
        function: {
          name: "tic_tac_toe_get_board",
          description:
            "Get the current tic-tac-toe GameSnapshot, including board, currentPlayer, and legalMoves.",
          parameters: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
        },
      },
      handler: (_args) => handler.getBoard({}),
    },
  ];
}

function panelStatus(snapshot: GameSnapshot): string {
  switch (snapshot.status) {
    case "idle":
      return "Ready to play";
    case "won":
      return "Game complete";
    case "draw":
      return "Game complete";
    case "in_progress":
      return snapshot.currentPlayer === "user" ? "Your turn" : "Agent's turn";
  }
}

function panelResult(snapshot: GameSnapshot): GridPanelResult | undefined {
  if (snapshot.status === "draw") {
    return {
      title: "It's a draw",
      message: "No more moves — nobody completed three in a row.",
      status: "default",
    };
  }
  if (snapshot.status !== "won") {
    return undefined;
  }
  if (snapshot.winner === "user") {
    return {
      title: "You win!",
      message: "You completed three in a row.",
      status: "success",
    };
  }
  return {
    title: "You lose",
    message: "The agent completed three in a row.",
    status: "error",
  };
}

function deriveSlotState(
  snapshot: GameSnapshot,
  actionsHandler: {
    clickCell(snapshot: GameSnapshot, row: number, col: number): Promise<void>;
    newGame(): Promise<void>;
    resetGame(): Promise<void>;
  },
): SlotState {
  const gameKey = snapshot.gameId || "idle";
  const cells: GridPanelCell[] = [];
  const line = winningLine(snapshot.board);
  const resultBanner = panelResult(snapshot);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const mark = snapshot.board[row]![col];
      const id = `${gameKey}:${row}-${col}`;
      const canUserClick =
        snapshot.status === "in_progress" &&
        snapshot.currentPlayer === "user" &&
        mark === null;
      const isLastMove =
        snapshot.lastMove?.row === row && snapshot.lastMove?.col === col;
      cells.push({
        id,
        label: mark ?? "",
        ariaLabel: `Row ${row + 1}, column ${col + 1}: ${mark ?? "empty"}`,
        // Preserve the winning line when the game finishes.
        status: line?.some(([r, c]) => r === row && c === col)
          ? "success"
          : isLastMove
            ? "active"
            : "default",
        disabled: !canUserClick,
        onClick: canUserClick
          ? () => actionsHandler.clickCell(snapshot, row, col)
          : undefined,
      });
    }
  }

  const actions: PanelAction[] = [
    {
      id: "new-game",
      label: "New game",
      variant: "primary",
      onClick: () => actionsHandler.newGame(),
    },
  ];
  actions.push({
    id: "reset",
    label: "Clear",
    variant: "secondary",
    disabled: snapshot.status === "idle",
    onClick: () => actionsHandler.resetGame(),
  });

  return {
    badge:
      snapshot.status === "in_progress"
        ? snapshot.currentPlayer === "user"
          ? "you"
          : "ai"
        : snapshot.status === "won"
          ? "!"
          : null,
    visible: true,
    panel: {
      type: "grid",
      title: "Tic-Tac-Toe",
      status: { label: resultBanner?.title ?? panelStatus(snapshot) },
      retainGridOnResult: true,
      ...(snapshot.lastMove && snapshot.status === "in_progress"
        ? {
            change: {
              revision: snapshot.moveIndex,
              ids: [
                `${gameKey}:${snapshot.lastMove.row}-${snapshot.lastMove.col}`,
              ],
            },
          }
        : {}),
      columns: 3,
      emptyMessage: "Start a game to play",
      cells,
      result: resultBanner,
      actions,
    },
  };
}

type ConversationGameEventType =
  "game.move" | "game.started" | "game.reset" | "game.ended";

function isFinished(snapshot: GameSnapshot): boolean {
  return snapshot.status === "won" || snapshot.status === "draw";
}

function eventDeduplicationKey(
  type: ConversationGameEventType,
  snapshot: GameSnapshot,
  createId: () => string,
): string {
  switch (type) {
    case "game.move":
      return `move:${snapshot.gameId}:${snapshot.moveIndex}`;
    case "game.started":
      return `started:${snapshot.gameId}`;
    case "game.reset":
      return `reset:${createId()}`;
    case "game.ended":
      return `ended:${snapshot.gameId}:${snapshot.status}:${snapshot.moveIndex}`;
  }
}

function createRuntime(
  host: ExtensionHostEnvironment,
): ExtensionRuntimeContribution {
  const conversationEvents = host.conversationEvents;
  const logger = host.logger;
  if (!conversationEvents || !logger) {
    throw new Error(
      "Tic-tac-toe requires conversationEvents and logger host capabilities",
    );
  }

  const createId = () => globalThis.crypto.randomUUID();
  const operations = createOperationQueue();
  const managerDeps = {
    createId,
    onListenerError: (error: unknown) => {
      logger.error("Game event listener failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    },
  };
  const manager = new GameManager(managerDeps);
  const stageManager = () => new GameManager(managerDeps, manager.getState());

  const publish = async (
    type: ConversationGameEventType,
    snapshot: GameSnapshot,
    turnPolicy: "record-only" | "start-turn" = "start-turn",
    requiredToolName?: string,
  ): Promise<void> => {
    try {
      await conversationEvents.publish({
        type,
        payload: toEventPayload(snapshot),
        turnPolicy,
        requiredToolName,
        deduplicationKey: eventDeduplicationKey(type, snapshot, createId),
      });
    } catch (error) {
      logger.error("Failed to publish game event", {
        type,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  };

  const publishUserOutcome = async (snapshot: GameSnapshot): Promise<void> => {
    if (isFinished(snapshot)) {
      await publish("game.ended", snapshot, "start-turn");
      return;
    }
    await publish("game.move", snapshot, "start-turn", "tic_tac_toe_place");
  };

  const slotActions = {
    clickCell: (expected: GameSnapshot, row: number, col: number) =>
      operations.enqueue(async () => {
        const current = manager.getState();
        if (
          current.gameId !== expected.gameId ||
          current.moveIndex !== expected.moveIndex
        ) {
          return;
        }
        const staged = stageManager();
        const result = staged.placeUserMark(row, col);
        if (!result.ok) return;
        await publishUserOutcome(result.state);
        manager.commit(
          result.state,
          isFinished(result.state) ? "game:finished" : "game:move",
        );
      }),
    newGame: () =>
      operations.enqueue(async () => {
        const staged = stageManager();
        const nextState = staged.start({
          userMark: "X",
          firstPlayer: "user",
        });
        await publish("game.started", nextState);
        manager.commit(nextState, "game:started");
      }),
    resetGame: () =>
      operations.enqueue(async () => {
        const staged = stageManager();
        const nextState = staged.reset();
        await publish("game.reset", nextState);
        manager.commit(nextState, "game:reset");
      }),
  };

  const slotState = createSlotState(
    deriveSlotState(manager.getState(), slotActions),
    (error) => {
      logger.error("Tic-tac-toe slot listener failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    },
  );
  const unsubscribeSlot = manager.onStateChange((event) => {
    slotState.replaceState(deriveSlotState(event.state, slotActions));
  });

  const placeMark = (
    player: Player,
    { row, col, gameId, moveIndex }: PlaceMarkArgs,
  ): Promise<ToolResult> =>
    operations.enqueue(async () => {
      const checkpoint = manager.getState();
      if (checkpoint.gameId !== gameId || checkpoint.moveIndex !== moveIndex) {
        return {
          success: false,
          error: "That turn has ended. Do not replay the move.",
          retryable: false,
          data: checkpoint,
        };
      }
      const staged = stageManager();
      const result =
        player === "agent"
          ? staged.placeAgentMark(row, col)
          : staged.placeUserMark(row, col);
      if (!result.ok) {
        return {
          success: false,
          error: result.error,
          retryable:
            result.code === "illegal-move" ||
            result.code === "invalid-coordinate",
          data: manager.getState(),
        };
      }
      // Durable end mark for later turns; no start-turn — agent is already mid-turn.
      if (isFinished(result.state)) {
        try {
          await publish("game.ended", result.state, "record-only");
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
            retryable: true,
            data: manager.getState(),
          };
        }
      }
      const committed = manager.commit(
        result.state,
        isFinished(result.state) ? "game:finished" : "game:move",
      );
      return { success: true, data: committed };
    });

  const handler: TicTacToeToolHandler = {
    start: ({ userMark, firstPlayer }) =>
      operations.enqueue(() => ({
        success: true,
        data: manager.start({
          userMark: userMark ?? "X",
          firstPlayer: firstPlayer ?? "user",
        }),
      })),
    place: (args) => placeMark("agent", args),
    placeForUser: (args) => placeMark("user", args),
    getBoard: () => ({ success: true, data: manager.getState() }),
  };

  return {
    tools: createTicTacToeTools(handler),
    slots: [
      {
        id: `${DEFAULT_EXTENSION_ID}.board`,
        label: "Tic-Tac-Toe",
        icon: "game",
        priority: 70,
        state: slotState,
      },
    ],
    dispose: () => {
      unsubscribeSlot();
      manager.destroy();
      return operations.close();
    },
  };
}

/**
 * Create the tic-tac-toe extension (optional / canDisable).
 */
export function createExtension(): RagdollExtension {
  return defineExtension({
    id: DEFAULT_EXTENSION_ID,
    name: "Tic-Tac-Toe",
    version: "0.4.1",
    description: "Play a game of tic-tac-toe with your assistant",
    requiredCapabilities: REQUIRED_HOST_CAPABILITIES,
    optionalCapabilities: [],
    createRuntime: (host) => createRuntime(host),
  });
}
