import { expect, it } from "bun:test";
import { createTicTacToeTools } from "./index.js";
import { toolContext } from "../../ragdoll-extensions/tests/tool-context.js";

it("rejects malformed game arguments without reaching game handlers and preserves retryability", async () => {
  const calls: unknown[] = [];
  const tools = createTicTacToeTools({
    start: (args) => {
      calls.push(args);
      return { success: true };
    },
    place: (args) => {
      calls.push(args);
      return { success: true };
    },
    placeForUser: () => ({ success: true }),
    getBoard: () => ({ success: true }),
  });
  const start = tools.find(
    (tool) => tool.definition.function.name === "tic_tac_toe_start",
  );
  const place = tools.find(
    (tool) => tool.definition.function.name === "tic_tac_toe_place",
  );
  if (!start || !place) throw new Error("Missing game tools");
  for (const args of [{ userMark: 1 }, { firstPlayer: "invalid" }]) {
    expect(
      (await start.handler(args, toolContext("tic-tac-toe"))).success,
    ).toBe(false);
  }
  for (const args of [
    { row: 1, col: 2 },
    { row: NaN, col: 0 },
    { row: 0.5, col: 1 },
    { row: 3, col: 0 },
    { row: 0, col: "1" },
  ]) {
    const validation = await place.validate?.(args);
    expect(validation?.valid).toBe(false);
    expect(await place.handler(args, toolContext("tic-tac-toe"))).toEqual({
      success: false,
      error: validation?.error,
      retryable: true,
    });
  }
  expect(calls).toEqual([]);
  await start.handler(
    { userMark: "O", firstPlayer: "agent" },
    toolContext("tic-tac-toe"),
  );
  await place.handler(
    { row: 1, col: 2, gameId: "g", moveIndex: 0 },
    toolContext("tic-tac-toe"),
  );
  expect(calls).toEqual([
    { userMark: "O", firstPlayer: "agent" },
    { row: 1, col: 2, gameId: "g", moveIndex: 0 },
  ]);
});
