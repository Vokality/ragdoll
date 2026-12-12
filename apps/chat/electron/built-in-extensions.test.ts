import { describe, expect, it } from "bun:test";
import { BUILT_IN_EXTENSIONS } from "./built-in-extensions.js";

describe("built-in extension descriptors", () => {
  it("keeps Working List always on and allows Pomodoro to be disabled", () => {
    const permissions = new Map(
      BUILT_IN_EXTENSIONS.map(({ descriptor }) => [
        descriptor.extensionId,
        descriptor.canDisable,
      ]),
    );
    expect(permissions.get("working-list")).toBe(false);
    expect(permissions.get("notes")).toBe(false);
    expect(permissions.get("pomodoro")).toBe(true);
  });

  it("registers the eight built-in extensions from their package descriptors", () => {
    expect(
      BUILT_IN_EXTENSIONS.map(({ descriptor }) => descriptor.extensionId),
    ).toEqual([
      "character",
      "tasks",
      "working-list",
      "notes",
      "pomodoro",
      "tic-tac-toe",
      "flash-cards",
      "canvas",
    ]);
  });
});
