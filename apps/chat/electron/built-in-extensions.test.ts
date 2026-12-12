import { expect, test } from "bun:test";
import { BUILT_IN_EXTENSIONS } from "./built-in-extensions.js";
test("only required features remain built into Lumen", () => {
  expect(
    BUILT_IN_EXTENSIONS.map(({ descriptor }) => descriptor.extensionId),
  ).toEqual(["character", "tasks", "working-list", "notes"]);
  expect(
    BUILT_IN_EXTENSIONS.every(({ descriptor }) => !descriptor.canDisable),
  ).toBe(true);
});
