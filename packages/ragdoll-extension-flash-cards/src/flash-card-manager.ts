/**
 * FlashCardManager - Decks, SRS scheduling, and ephemeral review sessions.
 */

import { z } from "@vokality/ragdoll-extensions";
import { SLOT_ANSWER_MAX_LENGTH } from "@vokality/ragdoll-extensions/slots";

export function answerText(value: string): string {
  const answer = value.trim().replace(/[\r\n]+/g, " ");
  if (!answer || answer.length > SLOT_ANSWER_MAX_LENGTH)
    throw new Error(
      `Use an answer of 1–${SLOT_ANSWER_MAX_LENGTH} characters. Split longer answers into multiple cards.`,
    );
  return answer;
}

export const FLASH_CARDS_STORAGE_VERSION = 1 as const;

export type Rating = "again" | "hard" | "easy";

export interface FlashCard {
  id: string;
  front: string;
  back: string;
  dueAt: number;
  intervalMs: number;
  ease: number;
}

export interface FlashDeck {
  id: string;
  name: string;
  cards: FlashCard[];
  createdAt: number;
}

/** Durable subset persisted to host storage. */
export interface DurableFlashCardState {
  version: typeof FLASH_CARDS_STORAGE_VERSION;
  decks: FlashDeck[];
}

export type ReviewPhase = "front" | "revealed";

export interface ReviewResult {
  title: string;
  message?: string;
  status: "success" | "error" | "default";
  correct: boolean;
}

export interface ReviewQueueEntry {
  deckId: string;
  cardId: string;
}

export interface ReviewAttemptRecord {
  attemptId: string;
  deckId: string;
  cardId: string;
  front: string;
  expectedAnswer: string;
  submittedAnswer: string;
  correct: boolean;
  rating?: Rating;
}

export interface ReviewSummary {
  sessionId: string;
  reason: "completed" | "ended";
  startedAt: number;
  endedAt: number;
  total: number;
  correct: number;
  incorrect: number;
  ratings: Record<Rating, number>;
  attempts: ReviewAttemptRecord[];
}

export interface ReviewSession {
  sessionId: string | null;
  startedAt: number | null;
  queue: ReviewQueueEntry[];
  currentIndex: number;
  attemptId: string | null;
  phase: ReviewPhase;
  result: ReviewResult | null;
  submittedAnswer: string | null;
  attempts: ReviewAttemptRecord[];
}

export interface FlashCardViewState {
  durable: DurableFlashCardState;
  session: ReviewSession;
  pending: boolean;
}

export type FlashCardEventType =
  | "state:changed"
  | "deck:added"
  | "deck:renamed"
  | "deck:removed"
  | "card:added"
  | "card:updated"
  | "card:removed"
  | "review:started"
  | "review:ended"
  | "answer:submitted"
  | "card:rated";

export interface FlashCardEvent {
  type: FlashCardEventType;
  state: FlashCardViewState;
  timestamp: number;
  summary?: ReviewSummary;
}

export type FlashCardEventCallback = (event: FlashCardEvent) => void;

export interface FlashCardManagerDependencies {
  createId(): string;
  now(): number;
  onListenerError: (error: unknown) => void;
}

export const SRS_INTERVALS_MS = {
  again: 60_000,
  hard: 600_000,
  easy: 86_400_000,
} as const;

const LONGEST_INTERVAL_MS = 365 * SRS_INTERVALS_MS.easy;

/**
 * Each easy answer waits longer than the last. The others start over. Only time
 * the card has waited counts, so practising before it is due adds little.
 */
function schedule(
  card: Pick<FlashCard, "dueAt" | "intervalMs" | "ease">,
  rating: Rating,
  now: number,
) {
  const early = Math.max(0, card.dueAt - now);
  const change = rating === "easy" ? 0.15 : rating === "hard" ? -0.15 : -0.3;
  const ease = Math.max(
    1.3,
    card.ease + (rating === "easy" && early > 0 ? 0 : change),
  );
  const first = SRS_INTERVALS_MS[rating];
  const waited = Math.max(0, card.intervalMs - early);
  const intervalMs =
    rating === "easy"
      ? Math.min(
          Math.max(first, card.intervalMs, Math.round(waited * ease)),
          LONGEST_INTERVAL_MS,
        )
      : first;
  return { dueAt: now + intervalMs, intervalMs, ease };
}

export const EMPTY_DURABLE_STATE: DurableFlashCardState = {
  version: FLASH_CARDS_STORAGE_VERSION,
  decks: [],
};

function createIdleSession(): ReviewSession {
  return {
    sessionId: null,
    startedAt: null,
    queue: [],
    currentIndex: 0,
    attemptId: null,
    phase: "front",
    result: null,
    submittedAnswer: null,
    attempts: [],
  };
}

function cloneAttempts(
  attempts: readonly ReviewAttemptRecord[],
): ReviewAttemptRecord[] {
  return attempts.map((attempt) => ({ ...attempt }));
}

function emptyRatings(): Record<Rating, number> {
  return { again: 0, hard: 0, easy: 0 };
}

function normalizeAnswer(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .replace(/^[\s¡¿]+|[\s.!?…]+$/g, "")
    .toLowerCase();
}

/** Drop accents such as á and ç. Marks other scripts need stay in place. */
function withoutAccents(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Everything that counts as right for a card. “Obrigado / Obrigada” takes either
 * form, and a note in brackets, as in “Olá (informal)”, is optional.
 */
function acceptedAnswers(back: string): string[] {
  const forms = [back, ...back.split(/\s\/\s|;/)];
  return forms
    .flatMap((form) => [form, form.replace(/\s+\([^)]*\)/g, "")])
    .map(normalizeAnswer)
    .filter(Boolean);
}

function gradeAnswer(answer: string, back: string): ReviewResult {
  const given = normalizeAnswer(answer);
  const accepted = acceptedAnswers(back);
  if (given === normalizeAnswer(back) || accepted.includes(given))
    return { title: "Correct", status: "success", correct: true };
  if (accepted.map(withoutAccents).includes(withoutAccents(given)))
    return {
      title: "Correct",
      message: `Mind the accents. You typed “${answer.trim()}”.`,
      status: "success",
      correct: true,
    };
  return {
    title: "Not quite",
    message: `You typed “${answer.trim()}”.`,
    status: "error",
    correct: false,
  };
}

const flashCardSchema = z.strictObject({
  id: z.string().min(1),
  front: z.string().min(1),
  back: z.string().min(1),
  dueAt: z.number().finite(),
  intervalMs: z.number().finite().positive(),
  ease: z.number().finite().min(1.3),
});

const flashDeckSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  cards: z.array(flashCardSchema),
  createdAt: z.number().finite(),
});

const durableFlashCardStateSchema: z.ZodType<DurableFlashCardState> = z
  .strictObject({
    version: z.literal(FLASH_CARDS_STORAGE_VERSION),
    decks: z.array(flashDeckSchema),
  })
  .superRefine((state, ctx) => {
    const deckIds = new Set<string>();
    const cardIds = new Set<string>();
    for (let d = 0; d < state.decks.length; d++) {
      const deck = state.decks[d]!;
      if (deckIds.has(deck.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["decks", d, "id"],
          message: `Duplicate deck id: ${deck.id}`,
        });
      } else {
        deckIds.add(deck.id);
      }
      for (let c = 0; c < deck.cards.length; c++) {
        const card = deck.cards[c]!;
        if (cardIds.has(card.id)) {
          ctx.addIssue({
            code: "custom",
            path: ["decks", d, "cards", c, "id"],
            message: `Duplicate card id: ${card.id}`,
          });
        } else {
          cardIds.add(card.id);
        }
      }
    }
  });

export function isDurableFlashCardState(
  value: unknown,
): value is DurableFlashCardState {
  return durableFlashCardStateSchema.safeParse(value).success;
}

export class FlashCardManager {
  private durable: DurableFlashCardState = EMPTY_DURABLE_STATE;
  private session: ReviewSession = createIdleSession();
  private pending = false;
  private saved: DurableFlashCardState | null = null;
  private listeners = new Set<FlashCardEventCallback>();
  private readonly dependencies: FlashCardManagerDependencies;

  constructor(
    initialState: DurableFlashCardState,
    dependencies: FlashCardManagerDependencies,
  ) {
    this.dependencies = dependencies;
    this.loadDurable(initialState);
    this.markSaved();
  }

  /** Whether decks or cards changed. Every change replaces the durable state. */
  get hasUnsavedChanges(): boolean {
    return this.durable !== this.saved;
  }

  markSaved(): void {
    this.saved = this.durable;
  }

  loadDurable(state: DurableFlashCardState): void {
    this.durable = {
      version: FLASH_CARDS_STORAGE_VERSION,
      decks: state.decks.map((deck) => ({
        ...deck,
        cards: deck.cards.map((card) => ({ ...card })),
      })),
    };
    this.emit("state:changed");
  }

  /** Restore durable + session after a failed persistence commit. */
  restoreCheckpoint(
    durable: DurableFlashCardState,
    session: ReviewSession,
    pending = false,
  ): void {
    this.durable = {
      version: FLASH_CARDS_STORAGE_VERSION,
      decks: durable.decks.map((deck) => ({
        ...deck,
        cards: deck.cards.map((card) => ({ ...card })),
      })),
    };
    this.session = {
      ...session,
      queue: session.queue.map((entry) => ({ ...entry })),
      attempts: cloneAttempts(session.attempts),
    };
    this.pending = pending;
    this.emit("state:changed");
  }

  getDurableState(): DurableFlashCardState {
    return {
      version: FLASH_CARDS_STORAGE_VERSION,
      decks: this.durable.decks.map((deck) => ({
        ...deck,
        cards: deck.cards.map((card) => ({ ...card })),
      })),
    };
  }

  getState(): FlashCardViewState {
    return {
      durable: this.getDurableState(),
      session: {
        ...this.session,
        queue: this.session.queue.map((entry) => ({ ...entry })),
        attempts: cloneAttempts(this.session.attempts),
      },
      pending: this.pending,
    };
  }

  setPending(pending: boolean): void {
    if (this.pending === pending) return;
    this.pending = pending;
    this.emit("state:changed");
  }

  getDeck(deckId: string): FlashDeck | undefined {
    return this.durable.decks.find((deck) => deck.id === deckId);
  }

  listDecks(): FlashDeck[] {
    return this.getDurableState().decks;
  }

  countDueCards(
    deckId?: string,
    now: number = this.dependencies.now(),
  ): number {
    const decks = deckId
      ? this.durable.decks.filter((deck) => deck.id === deckId)
      : this.durable.decks;
    return decks.reduce(
      (total, deck) =>
        total + deck.cards.filter((card) => card.dueAt <= now).length,
      0,
    );
  }

  listDueCards(
    deckId?: string,
    now: number = this.dependencies.now(),
  ): FlashCard[] {
    const decks = deckId
      ? this.durable.decks.filter((deck) => deck.id === deckId)
      : this.durable.decks;
    return decks.flatMap((deck) =>
      deck.cards
        .filter((card) => card.dueAt <= now)
        .map((card) => ({ ...card })),
    );
  }

  getCurrentCard(): FlashCard | null {
    if (!this.session.attemptId) return null;
    const entry = this.session.queue[this.session.currentIndex];
    if (!entry) return null;
    const deck = this.getDeck(entry.deckId);
    return deck?.cards.find((card) => card.id === entry.cardId) ?? null;
  }

  addDeck(name: string): FlashDeck {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Deck name is required");
    const deck: FlashDeck = {
      id: this.dependencies.createId(),
      name: trimmed,
      cards: [],
      createdAt: this.dependencies.now(),
    };
    this.durable = {
      ...this.durable,
      decks: [...this.durable.decks, deck],
    };
    this.emit("deck:added");
    return { ...deck, cards: [] };
  }

  addCard(deckId: string, front: string, back: string): FlashCard {
    const trimmedFront = front.trim();
    const trimmedBack = answerText(back);
    if (!trimmedFront || !trimmedBack) {
      throw new Error("Card front and back are required");
    }
    const deckIndex = this.durable.decks.findIndex(
      (deck) => deck.id === deckId,
    );
    if (deckIndex < 0) throw new Error(`Deck not found: ${deckId}`);

    const card: FlashCard = {
      id: this.dependencies.createId(),
      front: trimmedFront,
      back: trimmedBack,
      dueAt: this.dependencies.now(),
      intervalMs: SRS_INTERVALS_MS.again,
      ease: 2.5,
    };
    const decks = this.durable.decks.map((deck, index) =>
      index === deckIndex ? { ...deck, cards: [...deck.cards, card] } : deck,
    );
    this.durable = { ...this.durable, decks };
    this.emit("card:added");
    return { ...card };
  }

  renameDeck(deckId: string, name: string): FlashDeck {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Deck name is required");
    const deck = this.requireDeck(deckId);
    const renamed = { ...deck, name: trimmed };
    this.durable = {
      ...this.durable,
      decks: this.durable.decks.map((item) => (item === deck ? renamed : item)),
    };
    this.emit("deck:renamed");
    return { ...renamed, cards: deck.cards.map((card) => ({ ...card })) };
  }

  updateCard(
    cardId: string,
    changes: { front?: string; back?: string },
  ): FlashCard {
    const deck = this.requireDeckWithCard(cardId);
    const update = (card: FlashCard): FlashCard => ({
      ...card,
      front: changes.front?.trim() || card.front,
      back: changes.back === undefined ? card.back : answerText(changes.back),
    });
    const cards = deck.cards.map((card) =>
      card.id === cardId ? update(card) : card,
    );
    this.durable = {
      ...this.durable,
      decks: this.durable.decks.map((item) =>
        item === deck ? { ...deck, cards } : item,
      ),
    };
    this.emit("card:updated");
    const updated = cards.find((card) => card.id === cardId);
    if (!updated) throw new Error(`Card not found: ${cardId}`);
    return { ...updated };
  }

  /** Returns a summary when nothing is left of the review in progress. */
  removeDeck(deckId: string): ReviewSummary | null {
    const deck = this.requireDeck(deckId);
    this.durable = {
      ...this.durable,
      decks: this.durable.decks.filter((item) => item !== deck),
    };
    const summary = this.leaveOutOfReview(
      new Set(deck.cards.map((card) => card.id)),
    );
    this.emit("deck:removed", summary ?? undefined);
    return summary;
  }

  /** Returns a summary when nothing is left of the review in progress. */
  removeCard(cardId: string): ReviewSummary | null {
    const deck = this.requireDeckWithCard(cardId);
    const cards = deck.cards.filter((card) => card.id !== cardId);
    this.durable = {
      ...this.durable,
      decks: this.durable.decks.map((item) =>
        item === deck ? { ...deck, cards } : item,
      ),
    };
    const summary = this.leaveOutOfReview(new Set([cardId]));
    this.emit("card:removed", summary ?? undefined);
    return summary;
  }

  findCard(cardId: string): FlashCard | undefined {
    return this.durable.decks
      .flatMap((deck) => deck.cards)
      .find((card) => card.id === cardId);
  }

  private requireDeck(deckId: string): FlashDeck {
    const deck = this.getDeck(deckId);
    if (!deck) throw new Error(`Deck not found: ${deckId}`);
    return deck;
  }

  private requireDeckWithCard(cardId: string): FlashDeck {
    const deck = this.durable.decks.find((item) =>
      item.cards.some((card) => card.id === cardId),
    );
    if (!deck) throw new Error(`Card not found: ${cardId}`);
    return deck;
  }

  private leaveOutOfReview(removed: ReadonlySet<string>): ReviewSummary | null {
    const { sessionId, queue, currentIndex } = this.session;
    if (!sessionId || !queue.some(({ cardId }) => removed.has(cardId)))
      return null;
    const stays = ({ cardId }: ReviewQueueEntry) => !removed.has(cardId);
    const left = queue.filter(stays);
    const index = queue.slice(0, currentIndex).filter(stays).length;
    if (index >= left.length) {
      const summary = this.buildSummary("ended");
      this.session = createIdleSession();
      return summary;
    }
    const current = queue[currentIndex];
    this.session = {
      ...this.session,
      queue: left,
      currentIndex: index,
      ...(current && !stays(current)
        ? {
            attemptId: this.dependencies.createId(),
            phase: "front",
            result: null,
            submittedAnswer: null,
          }
        : {}),
    };
    return null;
  }

  splitLongAnswers(): void {
    if (this.session.sessionId)
      throw new Error("End the current review before splitting cards.");
    this.durable = {
      ...this.durable,
      decks: this.durable.decks.map((deck) => ({
        ...deck,
        cards: deck.cards.flatMap((card) => {
          if (card.back.length <= SLOT_ANSWER_MAX_LENGTH) return [card];
          const parts: string[] = [];
          let text = card.back.trim();
          while (text.length > SLOT_ANSWER_MAX_LENGTH) {
            const boundary = text.lastIndexOf(" ", SLOT_ANSWER_MAX_LENGTH);
            let end = boundary > 0 ? boundary : SLOT_ANSWER_MAX_LENGTH;
            if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
            parts.push(text.slice(0, end));
            text = text.slice(end).trimStart();
          }
          if (text) parts.push(text);
          return parts.map((part, i) => ({
            ...card,
            id: i === 0 ? card.id : this.dependencies.createId(),
            front: `${card.front} (${i + 1}/${parts.length})`,
            back: answerText(part),
          }));
        }),
      })),
    };
    this.emit("state:changed");
  }

  nextDueAt(now: number): number | undefined {
    let next = Infinity;
    for (const deck of this.durable.decks)
      for (const card of deck.cards) {
        if (card.dueAt > now) next = Math.min(next, card.dueAt);
      }
    return Number.isFinite(next) ? next : undefined;
  }

  /** Reviews the cards that are due, or every card when `all` is set. */
  startReview(deckId?: string, all = false): ReviewSession {
    const now = this.dependencies.now();
    const chosen = (card: FlashCard) => all || card.dueAt <= now;
    const targetDecks = deckId
      ? this.durable.decks.filter((deck) => deck.id === deckId)
      : this.durable.decks;
    if (deckId && targetDecks.length === 0) {
      throw new Error(`Deck not found: ${deckId}`);
    }

    const due: ReviewQueueEntry[] = targetDecks.flatMap((deck) =>
      deck.cards
        .filter(chosen)
        .map((card) => ({ deckId: deck.id, cardId: card.id })),
    );
    if (
      targetDecks.some((deck) =>
        deck.cards.some(
          (card) => chosen(card) && card.back.length > SLOT_ANSWER_MAX_LENGTH,
        ),
      )
    ) {
      throw new Error(
        "Choose Split long answers on the Flash Cards panel before reviewing.",
      );
    }
    if (due.length === 0) {
      throw new Error(
        all ? "There are no cards to review" : "No cards are due for review",
      );
    }

    const startedAt = now;
    this.session = {
      sessionId: this.dependencies.createId(),
      startedAt,
      queue: due,
      currentIndex: 0,
      attemptId: this.dependencies.createId(),
      phase: "front",
      result: null,
      submittedAnswer: null,
      attempts: [],
    };
    this.emit("review:started");
    return this.getState().session;
  }

  endReview(): ReviewSummary | null {
    if (!this.session.sessionId) {
      return null;
    }
    const summary = this.buildSummary("ended");
    this.session = createIdleSession();
    this.emit("review:ended", summary);
    return summary;
  }

  submitAnswer(attemptId: string, answer: string): ReviewResult {
    if (
      this.session.phase !== "front" ||
      this.session.attemptId !== attemptId
    ) {
      throw new Error("Stale or invalid answer submission");
    }
    const card = this.getCurrentCard();
    const entry = this.session.queue[this.session.currentIndex];
    if (!card || !entry) throw new Error("No active card");

    const result = gradeAnswer(answer, card.back);
    const attempt: ReviewAttemptRecord = {
      attemptId,
      deckId: entry.deckId,
      cardId: entry.cardId,
      front: card.front,
      expectedAnswer: card.back,
      submittedAnswer: answer,
      correct: result.correct,
    };

    this.session = {
      ...this.session,
      phase: "revealed",
      result,
      submittedAnswer: answer,
      attempts: [...this.session.attempts, attempt],
    };
    this.emit("answer:submitted");
    return result;
  }

  rateCard(attemptId: string, rating: Rating): ReviewSummary | null {
    if (
      this.session.phase !== "revealed" ||
      this.session.attemptId !== attemptId
    ) {
      throw new Error("Stale or invalid rating");
    }
    const entry = this.session.queue[this.session.currentIndex];
    const card = this.getCurrentCard();
    if (!entry || !card) throw new Error("No active card");

    const next = schedule(card, rating, this.dependencies.now());

    this.durable = {
      ...this.durable,
      decks: this.durable.decks.map((deck) => ({
        ...deck,
        cards: deck.cards.map((candidate) =>
          candidate.id === card.id ? { ...candidate, ...next } : candidate,
        ),
      })),
    };

    const attempts = this.session.attempts.map((attempt) =>
      attempt.attemptId === attemptId ? { ...attempt, rating } : attempt,
    );

    let queue = this.session.queue;
    if (rating === "again") {
      queue = [...queue, { ...entry }];
    }

    const nextIndex = this.session.currentIndex + 1;
    if (nextIndex >= queue.length) {
      this.session = {
        ...this.session,
        attempts,
      };
      const summary = this.buildSummary("completed");
      this.session = createIdleSession();
      this.emit("card:rated");
      this.emit("review:ended", summary);
      return summary;
    }

    this.session = {
      sessionId: this.session.sessionId,
      startedAt: this.session.startedAt,
      queue,
      currentIndex: nextIndex,
      attemptId: this.dependencies.createId(),
      phase: "front",
      result: null,
      submittedAnswer: null,
      attempts,
    };
    this.emit("card:rated");
    return null;
  }

  private buildSummary(reason: "completed" | "ended"): ReviewSummary {
    const sessionId = this.session.sessionId;
    const startedAt = this.session.startedAt;
    if (!sessionId || startedAt === null) {
      throw new Error("Cannot summarize an idle review session");
    }
    const attempts = cloneAttempts(this.session.attempts);
    const ratings = emptyRatings();
    let correct = 0;
    for (const attempt of attempts) {
      if (attempt.correct) correct += 1;
      if (attempt.rating) ratings[attempt.rating] += 1;
    }
    return {
      sessionId,
      reason,
      startedAt,
      endedAt: this.dependencies.now(),
      total: attempts.length,
      correct,
      incorrect: attempts.length - correct,
      ratings,
      attempts,
    };
  }

  onStateChange(listener: FlashCardEventCallback): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  removeAllListeners(): void {
    this.listeners.clear();
  }

  private emit(type: FlashCardEventType, summary?: ReviewSummary): void {
    const event: FlashCardEvent = {
      type,
      state: this.getState(),
      timestamp: this.dependencies.now(),
      ...(summary ? { summary } : {}),
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.dependencies.onListenerError(error);
      }
    }
  }
}
