# Tic-Tac-Toe

Built-in Ragdoll extension that lets the user and agent play tic-tac-toe on a shared grid slot.

- **Tools:** `tic_tac_toe_start`, `tic_tac_toe_place`, `tic_tac_toe_place_for_user`, `tic_tac_toe_get_board`
- **Slot:** 3×3 grid panel; only the user clicks cells. The agent plays a square for the user only when they name it in chat
- **Events** (`start-turn` unless noted):
  - `game.started` / `game.reset` from panel actions
  - `game.move` after non-terminal user moves
  - `game.ended` after a win/draw (user finish on the board → `start-turn`; a finish from a tool → `record-only`)
- **Optional:** `canDisable: true` — toggle in settings

Pass `gameId` and `moveIndex` from the board that prompted the move alongside `row` and `col` to either place tool. A stale reply leaves the board unchanged. Use the latest board to decide whether a new move is needed.
