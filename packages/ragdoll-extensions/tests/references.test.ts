import { expect, it } from "bun:test";
import { matchReferences } from "../src/references.js";

const items = [
  { id: "food", title: "Groceries", detail: "Oats for the trip" },
  { id: "trip", title: "Trip plan", detail: "Pack a coat" },
  { id: "work", title: "Standup" },
];
const find = (query: string) =>
  matchReferences(items, query).map(({ id }) => id);

it("keeps every item in order for an empty query", () => {
  expect(find("  ")).toEqual(["food", "trip", "work"]);
});

it("matches every word in any order and puts title matches first", () => {
  expect(find("TRIP")).toEqual(["trip", "food"]);
  expect(find("coat plan")).toEqual(["trip"]);
  expect(find("trip standup")).toEqual([]);
});
