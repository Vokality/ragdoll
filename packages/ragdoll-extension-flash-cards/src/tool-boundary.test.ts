import { expect, it } from "bun:test";
import { createFlashCardTools } from "./index.js";
import { toolContext } from "../../ragdoll-extensions/tests/tool-context.js";

it("rejects malformed arguments before invoking domain handlers", async () => {
  const calls: unknown[] = [];
  const record = (args: unknown) => {
    calls.push(args);
    return { success: true };
  };
  const tools = createFlashCardTools({
    addDeck: record,
    addCard: record,
    listDecks: record,
    listCards: record,
    listDueCards: record,
    renameDeck: record,
    updateCard: record,
    removeDeck: record,
    removeCard: record,
    startReview: record,
    answerReviewCard: record,
    getReviewState: record,
    endReview: record,
    describeDeck: () => undefined,
    describeCard: () => undefined,
  });
  for (const { name, args } of [
    { name: "addDeck", args: { name: false } },
    { name: "addCard", args: { deckId: "id", front: "front", back: [] } },
    {
      name: "addCard",
      args: { deckId: "id", front: "Q", back: "a".repeat(2001) },
    },
    { name: "listDueCards", args: { deckId: 123 } },
    { name: "startReview", args: { deckId: " " } },
    { name: "startReview", args: { all: "yes" } },
    { name: "answerReviewCard", args: { answer: "" } },
    { name: "listCards", args: {} },
    { name: "renameDeck", args: { deckId: "id", name: "" } },
    { name: "updateCard", args: { cardId: "id" } },
    { name: "updateCard", args: { cardId: "id", back: " " } },
    { name: "removeDeck", args: {} },
    { name: "removeCard", args: { cardId: 4 } },
  ]) {
    const tool = tools.find((entry) => entry.definition.function.name === name);
    if (!tool) throw new Error(`Missing tool: ${name}`);
    const validation = await tool.validate?.(args);
    expect(validation?.valid).toBe(false);
    expect(validation?.retryable).toBe(true);
    expect(await tool.handler(args, toolContext("flash-cards"))).toEqual({
      success: false,
      error: validation?.error,
      retryable: true,
    });
  }
  expect(calls).toEqual([]);
});
