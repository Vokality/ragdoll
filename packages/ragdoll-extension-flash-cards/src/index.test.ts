import { describe, expect, it, jest } from "bun:test";
import {
  createRegistry,
  z,
  type ExtensionHostCapability,
  type HostTimersCapability,
} from "@vokality/ragdoll-extensions";
import {
  createExtensionPackageDescriptor,
  parseExtensionPackageJson,
} from "@vokality/ragdoll-extensions/loader";
import packageJson from "../package.json" with { type: "json" };
import {
  createExtension,
  FlashCardManager,
  isDurableFlashCardState,
  SRS_INTERVALS_MS,
} from "./index.js";
import {
  createTestHost,
  failWrites,
  systemTimers,
} from "../../ragdoll-extensions/tests/test-host.js";
import { toolContext } from "../../ragdoll-extensions/tests/tool-context.js";

const REQUIRED_CAPABILITIES = [
  "storage",
  "logger",
  "conversationEvents",
  "timers",
] as const;

function createHost(
  capabilities: readonly ExtensionHostCapability[] = REQUIRED_CAPABILITIES,
  onResume?: HostTimersCapability["onResume"],
) {
  return createTestHost(capabilities, {
    timers: {
      ...systemTimers,
      setInterval: () => {
        throw new Error("Unexpected interval");
      },
      onResume,
    },
  });
}

function createManager(now: number | (() => number) = 1_000) {
  let ids = 0;
  return new FlashCardManager(
    { version: 1, decks: [] },
    {
      createId: () => `id-${++ids}`,
      now: typeof now === "number" ? () => now : now,
      onListenerError: () => undefined,
    },
  );
}

describe("Flash cards package boundaries", () => {
  it("publishes its required host capabilities in package and runtime manifests", () => {
    const descriptor = createExtensionPackageDescriptor(
      parseExtensionPackageJson(JSON.stringify(packageJson)),
    );

    expect(descriptor?.requiredCapabilities).toEqual([
      ...REQUIRED_CAPABILITIES,
    ]);
    expect(createExtension().manifest.requiredCapabilities).toEqual([
      ...REQUIRED_CAPABILITIES,
    ]);
    expect(descriptor?.optionalCapabilities).toEqual([
      "lifecycle",
      "dailyActivity",
    ]);
    expect(createExtension().manifest.optionalCapabilities).toEqual([
      "lifecycle",
      "dailyActivity",
    ]);
    expect(descriptor?.capabilities).toEqual(["tools", "slots", "references"]);
  });

  it("loads its initial state from required host storage", async () => {
    const { host, reads } = createHost();
    const registry = createRegistry({
      now: Date.now,
      onListenerError: () => undefined,
    });

    await registry.register(createExtension(), { host });

    expect(reads).toEqual([{ extensionId: "flash-cards", key: "state" }]);
    await registry.destroy();
  });

  it("rolls a mutation back when required storage rejects the commit", async () => {
    const { host, onWrite } = createHost();
    onWrite(failWrites());
    const runtime = await createExtension().activate(host, {
      instanceId: "flash-cards-test",
      createdAt: 0,
    });
    const addDeck = runtime.tools?.find(
      (tool) => tool.definition.function.name === "addDeck",
    );
    const listDecks = runtime.tools?.find(
      (tool) => tool.definition.function.name === "listDecks",
    );
    if (!addDeck || !listDecks) {
      throw new Error("Flash card tools were not registered");
    }

    expect(
      await addDeck.handler({ name: "Spanish" }, toolContext("flash-cards")),
    ).toEqual({
      success: false,
      error: "storage unavailable",
    });
    expect(
      await listDecks.handler({}, toolContext("flash-cards")),
    ).toMatchObject({
      success: true,
      data: { decks: [] },
    });
    await runtime.dispose?.();
  });

  it.each([
    {
      answer: "hello",
      rating: "Easy",
      payload: {
        correct: 1,
        incorrect: 0,
        ratings: { again: 0, hard: 0, easy: 1 },
      },
      recap: { label: "1 of 1 correct", status: "success" },
    },
    {
      answer: "goodbye",
      rating: "Hard",
      payload: {
        correct: 0,
        incorrect: 1,
        ratings: { again: 0, hard: 1, easy: 0 },
      },
      recap: { label: "0 of 1 correct", status: "default" },
    },
  ])("reports the review after $answer is rated $rating", async (review) => {
    const { host, published } = createHost();
    const runtime = await createExtension().activate(host, {
      instanceId: "flash-cards-review-event",
      createdAt: 0,
    });
    const addDeck = runtime.tools?.find(
      (tool) => tool.definition.function.name === "addDeck",
    );
    const addCard = runtime.tools?.find(
      (tool) => tool.definition.function.name === "addCard",
    );
    const startReview = runtime.tools?.find(
      (tool) => tool.definition.function.name === "startReview",
    );
    const slot = runtime.slots?.[0];
    if (!addDeck || !addCard || !startReview || !slot) {
      throw new Error("Flash card runtime pieces were not registered");
    }

    const deckResult = await addDeck.handler(
      { name: "Spanish" },
      toolContext("flash-cards"),
    );
    expect(deckResult.success).toBe(true);
    const data = deckResult.data;
    if (
      !data ||
      typeof data !== "object" ||
      !("id" in data) ||
      typeof data.id !== "string"
    )
      throw new Error("Expected a deck ID");
    const deckId = data.id;
    await addCard.handler(
      { deckId, front: "hola", back: "hello" },
      toolContext("flash-cards"),
    );
    await startReview.handler({ deckId }, toolContext("flash-cards"));

    const panel = slot.state.getState().panel;
    if (
      panel.type !== "cards" ||
      panel.card.face !== "front" ||
      !panel.onSubmitAnswer
    ) {
      throw new Error("Expected front review panel");
    }
    await panel.onSubmitAnswer(review.answer);

    const revealed = slot.state.getState().panel;
    if (revealed.type !== "cards" || revealed.card.face !== "back") {
      throw new Error("Expected revealed review panel");
    }
    const rate = revealed.actions?.find(({ label }) => label === review.rating);
    if (!rate) throw new Error(`${review.rating} rating action missing`);
    await rate.onClick();

    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      type: "review.completed",
      turnPolicy: "start-turn",
      payload: {
        reason: "completed",
        total: 1,
        ...review.payload,
        omittedAttempts: 0,
      },
    });
    const finished = slot.state.getState().panel;
    if (finished.type !== "list") throw new Error("Expected the deck list");
    expect(finished.items).toContainEqual(
      expect.objectContaining(review.recap),
    );
    await runtime.dispose?.();
  });

  it("returns a record-only summary from the endReview tool", async () => {
    const { host, published } = createHost();
    const runtime = await createExtension().activate(host, {
      instanceId: "flash-cards-end-tool",
      createdAt: 0,
    });
    const addDeck = runtime.tools?.find(
      (tool) => tool.definition.function.name === "addDeck",
    );
    const addCard = runtime.tools?.find(
      (tool) => tool.definition.function.name === "addCard",
    );
    const startReview = runtime.tools?.find(
      (tool) => tool.definition.function.name === "startReview",
    );
    const endReview = runtime.tools?.find(
      (tool) => tool.definition.function.name === "endReview",
    );
    const slot = runtime.slots?.[0];
    if (!addDeck || !addCard || !startReview || !endReview || !slot) {
      throw new Error("Flash card runtime pieces were not registered");
    }

    const deckResult = await addDeck.handler(
      { name: "Spanish" },
      toolContext("flash-cards"),
    );
    const data = deckResult.data;
    if (
      !data ||
      typeof data !== "object" ||
      !("id" in data) ||
      typeof data.id !== "string"
    )
      throw new Error("Expected a deck ID");
    const deckId = data.id;
    await addCard.handler(
      { deckId, front: "hola", back: "hello" },
      toolContext("flash-cards"),
    );
    await startReview.handler({ deckId }, toolContext("flash-cards"));

    const panel = slot.state.getState().panel;
    if (
      panel.type !== "cards" ||
      panel.card.face !== "front" ||
      !panel.onSubmitAnswer
    ) {
      throw new Error("Expected front review panel");
    }
    await panel.onSubmitAnswer("nope");

    const ended = await endReview.handler({}, toolContext("flash-cards"));
    expect(ended).toMatchObject({
      success: true,
      data: {
        reason: "ended",
        total: 1,
        correct: 0,
        incorrect: 1,
      },
    });
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      type: "review.completed",
      turnPolicy: "record-only",
    });
    await runtime.dispose?.();
  });
});

describe("FlashCardManager", () => {
  const grade = (back: string, answer: string) => {
    const manager = createManager();
    const deck = manager.addDeck("Deck");
    manager.addCard(deck.id, "front", back);
    const { attemptId } = manager.startReview(deck.id);
    return manager.submitAnswer(attemptId ?? "", answer);
  };

  it.each([
    ["Obrigado / Obrigada", "obrigada"],
    ["Obrigado / Obrigada", "Obrigado / Obrigada"],
    ["Olá (informal)", "olá"],
    ["¿Cómo estás?", "cómo estás"],
    ["C++", "c++"],
    ["1/2", "1/2"],
  ])("accepts for “%s” the answer “%s”", (back, answer) => {
    expect(grade(back, answer)).toEqual({
      title: "Correct",
      status: "success",
      correct: true,
    });
  });

  it("accepts a missing accent and points it out", () => {
    expect(grade("Olá", "ola")).toEqual({
      title: "Correct",
      message: "Mind the accents. You typed “ola”.",
      status: "success",
      correct: true,
    });
  });

  it.each([
    ["Obrigado / Obrigada", "tchau"],
    ["C++", "C"],
    ["1/2", "1"],
    ["が", "か"],
  ])("rejects for “%s” the answer “%s”", (back, answer) => {
    expect(grade(back, answer)).toEqual({
      title: "Not quite",
      message: `You typed “${answer}”.`,
      status: "error",
      correct: false,
    });
  });

  it("grades answers and advances with attempt-scoped ratings", () => {
    const manager = createManager();
    const deck = manager.addDeck("Spanish");
    manager.addCard(deck.id, "hola", "hello");
    manager.addCard(deck.id, "adios", "goodbye");

    const session = manager.startReview(deck.id);
    const attemptA = session.attemptId!;
    expect(manager.submitAnswer(attemptA, "HELLO").correct).toBe(true);
    expect(manager.getState().session.phase).toBe("revealed");

    expect(() => manager.submitAnswer(attemptA, "again")).toThrow(
      /Stale or invalid/,
    );

    expect(manager.rateCard(attemptA, "easy")).toBeNull();
    const next = manager.getState().session;
    expect(next.phase).toBe("front");
    expect(next.attemptId).not.toBe(attemptA);
    expect(next.currentIndex).toBe(1);

    expect(() => manager.rateCard(attemptA, "easy")).toThrow(
      /Stale or invalid/,
    );
  });

  it("summarizes a completed review with grades and ratings", () => {
    const manager = createManager();
    const deck = manager.addDeck("Spanish");
    manager.addCard(deck.id, "hola", "hello");
    manager.addCard(deck.id, "adios", "goodbye");
    manager.startReview(deck.id);

    const first = manager.getState().session.attemptId!;
    manager.submitAnswer(first, "hello");
    expect(manager.rateCard(first, "easy")).toBeNull();

    const second = manager.getState().session.attemptId!;
    manager.submitAnswer(second, "wrong");
    const summary = manager.rateCard(second, "hard");
    expect(summary).toMatchObject({
      reason: "completed",
      total: 2,
      correct: 1,
      incorrect: 1,
      ratings: { again: 0, hard: 1, easy: 1 },
    });
    expect(manager.getState().session.attemptId).toBeNull();
  });

  it("requeues the same card after Again with a new attemptId", () => {
    const manager = createManager(5_000);
    const deck = manager.addDeck("Solo");
    const card = manager.addCard(deck.id, "uno", "one");
    manager.startReview(deck.id);
    const firstAttempt = manager.getState().session.attemptId!;
    manager.submitAnswer(firstAttempt, "wrong");
    expect(manager.rateCard(firstAttempt, "again")).toBeNull();

    const next = manager.getState().session;
    expect(next.attemptId).not.toBeNull();
    expect(next.attemptId).not.toBe(firstAttempt);
    expect(next.phase).toBe("front");
    expect(next.currentIndex).toBe(1);
    expect(next.queue).toHaveLength(2);
    expect(manager.getCurrentCard()?.id).toBe(card.id);
    expect(manager.getDeck(deck.id)?.cards[0]?.dueAt).toBe(
      5_000 + SRS_INTERVALS_MS.again,
    );
  });

  it("waits longer after each easy answer and starts over after a hard one", () => {
    let now = 0;
    const manager = createManager(() => now);
    const deck = manager.addDeck("Spanish");
    manager.addCard(deck.id, "hola", "hello");
    const day = SRS_INTERVALS_MS.easy;
    const rate = (rating: "easy" | "hard") => {
      manager.startReview();
      const { attemptId } = manager.getState().session;
      if (!attemptId) throw new Error("The card was not due");
      manager.submitAnswer(attemptId, "hello");
      manager.rateCard(attemptId, rating);
      const card = manager.getDeck(deck.id)?.cards[0];
      if (!card) throw new Error("The card is gone");
      now = card.dueAt;
      return card.intervalMs;
    };
    const easy = Array.from({ length: 12 }, () => rate("easy"));
    expect(easy[0]).toBe(day);
    expect(easy[1]).toBeGreaterThan(2 * day);
    expect(easy[2]).toBeGreaterThan(2 * easy[1]!);
    expect(easy.at(-1)).toBe(365 * day);
    expect(rate("hard")).toBe(SRS_INTERVALS_MS.hard);
    expect(rate("easy")).toBe(day);
  });

  it("does not push a card further away for practising it before it is due", () => {
    let now = 0;
    const manager = createManager(() => now);
    const deck = manager.addDeck("Spanish");
    manager.addCard(deck.id, "hola", "hello");
    const day = SRS_INTERVALS_MS.easy;
    const practise = () => {
      manager.startReview(deck.id, true);
      const { attemptId } = manager.getState().session;
      if (!attemptId) throw new Error("No card to practise");
      manager.submitAnswer(attemptId, "hello");
      manager.rateCard(attemptId, "easy");
      const card = manager.getDeck(deck.id)?.cards[0];
      if (!card) throw new Error("The card is gone");
      return card;
    };
    const cramming = Array.from({ length: 6 }, practise);
    expect(cramming.map(({ intervalMs }) => intervalMs)).toEqual(
      Array.from({ length: 6 }, () => day),
    );
    const { ease, dueAt } = cramming[5]!;
    expect(ease).toBe(cramming[0]!.ease);
    // Waiting out the interval is what makes the next one longer.
    now = dueAt;
    expect(practise().intervalMs).toBeGreaterThan(2 * day);
  });

  it("resolves current cards across multiple decks", () => {
    const manager = createManager();
    const spanish = manager.addDeck("Spanish");
    const french = manager.addDeck("French");
    manager.addCard(spanish.id, "hola", "hello");
    manager.addCard(french.id, "bonjour", "hello");
    manager.startReview();
    expect(manager.getCurrentCard()?.front).toBe("hola");
    const attempt = manager.getState().session.attemptId!;
    manager.submitAnswer(attempt, "hello");
    manager.rateCard(attempt, "easy");
    expect(manager.getCurrentCard()?.front).toBe("bonjour");
  });

  it("fails activation when storage returns corrupt state", async () => {
    const { host, saved } = createHost();
    saved.set("state", { version: 999, decks: "nope" });

    await expect(
      createExtension().activate(host, {
        instanceId: "flash-cards-corrupt",
        createdAt: 0,
      }),
    ).rejects.toThrow(/corrupt|Unsupported/i);
  });

  it("serializes overlapping mutations through the extension queue", async () => {
    const writeGate = Promise.withResolvers<void>();
    const writing = Promise.withResolvers<void>();
    const { host, writes, onWrite } = createHost();
    onWrite(async () => {
      if (writes() > 1) return;
      writing.resolve();
      await writeGate.promise;
    });

    const runtime = await createExtension().activate(host, {
      instanceId: "flash-cards-race",
      createdAt: 0,
    });
    const addDeck = runtime.tools?.find(
      (tool) => tool.definition.function.name === "addDeck",
    );
    if (!addDeck) throw new Error("addDeck missing");

    const first = addDeck.handler({ name: "A" }, toolContext("flash-cards"));
    const second = addDeck.handler({ name: "B" }, toolContext("flash-cards"));

    await writing.promise;
    expect(writes()).toBe(1);
    writeGate.resolve();
    await Promise.all([first, second]);

    const listDecks = runtime.tools?.find(
      (tool) => tool.definition.function.name === "listDecks",
    );
    if (!listDecks) throw new Error("listDecks missing");
    const listed = await listDecks.handler({}, toolContext("flash-cards"));
    expect(listed).toMatchObject({
      success: true,
      data: {
        decks: [{ name: "A" }, { name: "B" }],
      },
    });
    await runtime.dispose?.();
  });
});

it("refreshes the due badge and review button at the next deadline and cancels on dispose", async () => {
  jest.useFakeTimers({ now: 1000 });
  const registry = createRegistry({
    now: Date.now,
    onListenerError: console.error,
  });
  try {
    const deck = {
      id: "d",
      name: "French",
      createdAt: 0,
      cards: [
        {
          id: "c",
          front: "cat",
          back: "chat",
          intervalMs: 600000,
          ease: 2.5,
          dueAt: 601000,
        },
      ],
    };
    let unsubscribed = false;
    let resume = () => {};
    const { host, saved } = createHost(REQUIRED_CAPABILITIES, (listener) => {
      resume = listener;
      return () => {
        unsubscribed = true;
      };
    });
    saved.set("state", { version: 1, decks: [deck] });
    await registry.register(createExtension(), { host });
    const state = () =>
      registry.getSlot("flash-cards.main")?.slot.state.getState();
    expect(state()?.panel.actions?.[0]?.disabled).toBe(true);
    jest.advanceTimersByTime(601000);
    expect(state()).toMatchObject({
      badge: 1,
      panel: { actions: [{ disabled: false }] },
    });
    expect((await registry.executeTool("listDueCards", {})).data).toMatchObject(
      { cards: [{ id: "c" }] },
    );
    await state()?.panel.actions?.[0]?.onClick();
    const front = state()?.panel;
    if (front?.type !== "cards" || !front.onSubmitAnswer)
      throw new Error("Missing prompt");
    await front.onSubmitAnswer("chat");
    await state()
      ?.panel.actions?.find((a) => a.label === "Hard")
      ?.onClick();
    expect(state()?.panel.actions?.[0]?.disabled).toBe(true);
    expect(jest.getTimerCount()).toBe(1);
    resume();
    expect(jest.getTimerCount()).toBe(1);
    await registry.unregister("flash-cards");
    expect(unsubscribed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    resume();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    await registry.destroy();
    jest.useRealTimers();
  }
});

it("rejects impossible new answers and can split legacy answers without losing content", () => {
  const manager = createManager();
  const deck = manager.addDeck("Long answers");
  const back = "a".repeat(2001);
  expect(() => manager.addCard(deck.id, "Question", back)).toThrow("2000");
  const card = manager.addCard(deck.id, "Question", "x");
  manager.loadDurable({
    version: 1,
    decks: [{ ...deck, cards: [{ ...card, back }] }],
  });
  manager.splitLongAnswers();
  const cards = manager.listDueCards();
  expect(cards.map((c) => c.back.length)).toEqual([2000, 1]);
  expect(cards.map((c) => c.back).join("")).toBe(back);
});

it("saves only when cards change, and starts no turn for a review without answers", async () => {
  const { host, writes, published, milestones } = createHost([
    ...REQUIRED_CAPABILITIES,
    "dailyActivity",
  ]);
  const registry = createRegistry({
    now: Date.now,
    onListenerError: (error) => {
      throw error;
    },
  });
  await registry.register(createExtension(), { host });
  try {
    await registry.executeTool("addDeck", { name: "Spanish" });
    const { data } = await registry.executeTool("listDecks", {});
    const { decks } = z
      .object({ decks: z.array(z.object({ id: z.string() })) })
      .parse(data);
    await registry.executeTool("addCard", {
      deckId: decks[0]?.id,
      front: "hola",
      back: "hello",
    });
    expect(writes()).toBe(2);
    const panel = () => {
      const current = registry
        .getSlot("flash-cards.main")
        ?.slot.state.getState();
      if (!current) throw new Error("Missing card");
      return current.panel;
    };
    const press = (label: string) =>
      panel()
        .actions?.find((action) => action.label === label)
        ?.onClick();
    await panel().actions?.[0]?.onClick();
    await press("End");
    expect(published).toEqual([]);
    expect(milestones).toEqual([]);
    await panel().actions?.[0]?.onClick();
    const review = panel();
    if (review.type !== "cards") throw new Error("Expected a card");
    await review.onSubmitAnswer?.("hello");
    expect(writes()).toBe(2);
    await press("Easy");
    expect(writes()).toBe(3);
    expect(milestones).toMatchObject([{ kind: "review" }]);
    expect(published).toMatchObject([{ turnPolicy: "start-turn" }]);
  } finally {
    await registry.destroy();
  }
});

it("offers decks with their cards as references", async () => {
  const registry = createRegistry({
    now: Date.now,
    onListenerError: () => undefined,
  });
  await registry.register(createExtension(), { host: createHost().host });
  try {
    await registry.executeTool("addDeck", { name: "Spanish" });
    const [{ provider } = { provider: undefined }] =
      registry.getReferenceProviders();
    const { signal } = new AbortController();
    const [deck] = (await provider?.search("span", signal)) ?? [];
    expect(deck).toMatchObject({ title: "Spanish", detail: "0 cards" });
    await registry.executeTool("addCard", {
      deckId: deck?.id,
      front: "hola",
      back: "hello",
    });
    expect(await provider?.read(deck?.id ?? "", signal)).toMatchObject({
      title: "Spanish",
      text: expect.stringContaining("hola → hello"),
    });
    expect(await provider?.read("missing", signal)).toBeNull();
  } finally {
    await registry.destroy();
  }
});

const deckListSchema = z.object({
  decks: z.array(z.object({ id: z.string(), name: z.string() })),
});
const cardListSchema = z.object({
  cards: z.array(z.object({ id: z.string() })),
});

async function startCards() {
  const { host, published } = createHost();
  const runtime = await createExtension().activate(host, {
    instanceId: "chat",
    createdAt: 0,
  });
  const tool = (name: string) => {
    const found = runtime.tools?.find(
      ({ definition }) => definition.function.name === name,
    );
    if (!found) throw new Error(`Missing tool ${name}`);
    return found;
  };
  const run = async (name: string, args: Record<string, unknown> = {}) =>
    tool(name).handler(args, toolContext("flash-cards"));
  await run("addDeck", { name: "Greetings" });
  const [deck] = deckListSchema.parse((await run("listDecks")).data).decks;
  if (!deck) throw new Error("Missing deck");
  for (const [front, back] of [
    ["Hello", "Bonjour"],
    ["Goodbye", "Au revoir"],
  ])
    await run("addCard", { deckId: deck.id, front, back });
  const { cards } = cardListSchema.parse(
    (await run("listCards", { deckId: deck.id })).data,
  );
  return {
    published,
    run,
    tool,
    deckId: deck.id,
    hello: cards[0]?.id ?? "",
    stop: () => runtime.dispose?.(),
  };
}

describe("Flash cards in chat", () => {
  it("runs a whole quiz without giving an answer away early", async () => {
    const { run, published, stop } = await startCards();

    expect((await run("startReview")).data).toEqual({
      reviewing: true,
      question: "Hello",
      position: 1,
      total: 2,
    });
    expect(JSON.stringify((await run("getReviewState")).data)).not.toContain(
      "Bonjour",
    );
    expect(
      (await run("answerReviewCard", { answer: "bonjour" })).data,
    ).toMatchObject({
      correct: true,
      expectedAnswer: "Bonjour",
      next: { question: "Goodbye", position: 2, total: 2 },
    });
    // A missed card comes back at the end.
    expect(
      (await run("answerReviewCard", { answer: "Salut" })).data,
    ).toMatchObject({
      correct: false,
      expectedAnswer: "Au revoir",
      next: { question: "Goodbye", position: 3, total: 3 },
    });
    expect(
      (await run("answerReviewCard", { answer: "au revoir" })).data,
    ).toMatchObject({ correct: true, finished: { correct: 2, total: 3 } });
    expect(published).toMatchObject([
      { type: "review.completed", turnPolicy: "record-only" },
    ]);
    expect((await run("answerReviewCard", { answer: "again" })).success).toBe(
      false,
    );
    await stop();
  });

  it("practises cards that aren't due when asked", async () => {
    const { run, stop } = await startCards();
    await run("startReview");
    await run("answerReviewCard", { answer: "Bonjour" });
    await run("answerReviewCard", { answer: "Au revoir" });

    expect(await run("startReview")).toMatchObject({
      success: false,
      error: "No cards are due for review",
    });
    expect((await run("startReview", { all: true })).data).toMatchObject({
      total: 2,
    });
    await stop();
  });

  it("renames, corrects and deletes with a named confirmation", async () => {
    const { run, tool, deckId, hello, stop } = await startCards();

    await run("renameDeck", { deckId, name: "French" });
    await run("updateCard", { cardId: hello, back: "Bonjour / Salut" });
    expect((await run("listCards", { deckId })).data).toMatchObject({
      deck: "French",
      cards: [{ front: "Hello", back: "Bonjour / Salut" }, {}],
    });

    for (const name of ["removeDeck", "removeCard"])
      expect(tool(name).effect).toBe("destructive");
    expect(tool("removeCard").confirmation?.({ cardId: hello })).toBe(
      "Delete the card “Hello”?",
    );
    expect(tool("removeDeck").confirmation?.({ deckId })).toBe(
      "Delete the deck “French” and its 2 cards?",
    );
    await run("removeDeck", { deckId });
    expect((await run("listDecks")).data).toEqual({ decks: [] });
    expect((await run("removeDeck", { deckId })).success).toBe(false);
    await stop();
  });

  it("carries on or ends the review when its cards are deleted", async () => {
    const { run, deckId, hello, stop } = await startCards();
    await run("startReview");
    await run("removeCard", { cardId: hello });
    expect((await run("getReviewState")).data).toEqual({
      reviewing: true,
      question: "Goodbye",
      position: 1,
      total: 1,
    });
    expect((await run("removeDeck", { deckId })).data).toEqual({
      reviewEnded: true,
    });
    expect((await run("getReviewState")).data).toEqual({ reviewing: false });
    await stop();
  });

  it("rejects corrupt durable payloads with NaN, Infinity, null, or duplicate IDs", async () => {
    const baseCard = {
      id: "c1",
      front: "Q",
      back: "A",
      dueAt: 1000,
      intervalMs: 60000,
      ease: 2.5,
    };
    const baseDeck = {
      id: "d1",
      name: "Deck",
      createdAt: 0,
      cards: [baseCard],
    };
    expect(isDurableFlashCardState({ version: 1, decks: [baseDeck] })).toBe(
      true,
    );
    for (const invalid of [
      null,
      {
        version: 1,
        decks: [{ ...baseDeck, cards: [{ ...baseCard, dueAt: Number.NaN }] }],
      },
      {
        version: 1,
        decks: [
          {
            ...baseDeck,
            cards: [{ ...baseCard, intervalMs: Number.POSITIVE_INFINITY }],
          },
        ],
      },
      {
        version: 1,
        decks: [{ ...baseDeck, cards: [{ ...baseCard, ease: 1.0 }] }],
      },
      {
        version: 1,
        decks: [{ ...baseDeck, cards: [baseCard, { ...baseCard }] }],
      },
      {
        version: 1,
        decks: [baseDeck, { ...baseDeck, cards: [] }],
      },
    ]) {
      expect(isDurableFlashCardState(invalid)).toBe(false);
    }

    const { host, saved } = createHost();
    saved.set("state", null);
    await expect(
      createExtension().activate(host, {
        instanceId: "corrupt-null",
        createdAt: 0,
      }),
    ).rejects.toThrow("Unsupported or corrupt flash card storage payload");
  });
});
