import { expect, test } from "bun:test";
import { completeMention, findMention } from "./mention";

test("finds the item being typed at the caret", () => {
  expect(findMention("@", 1)).toEqual({ start: 0, end: 1, query: "" });
  expect(findMention("Read @gro", 9)).toEqual({
    start: 5,
    end: 9,
    query: "gro",
  });
  expect(findMention("Read @weekly shop now", 17)).toEqual({
    start: 5,
    end: 17,
    query: "weekly shop",
  });
});

test("ignores email addresses, a lone @ and earlier lines", () => {
  expect(findMention("sam@example", 11)).toBeNull();
  expect(findMention("meet @ noon", 11)).toBeNull();
  expect(findMention("@gro\nnext", 9)).toBeNull();
  expect(findMention("Read @gro", 4)).toBeNull();
});

test("replaces only the searched text and leaves one space after it", () => {
  const mention = { start: 5, end: 9, query: "gro" };
  expect(completeMention("Read @gro", mention, "Groceries")).toEqual({
    text: "Read Groceries ",
    caret: 15,
  });
  expect(completeMention("Read @gro today", mention, "Groceries")).toEqual({
    text: "Read Groceries today",
    caret: 15,
  });
});
