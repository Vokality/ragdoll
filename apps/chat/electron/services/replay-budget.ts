import { startOfText } from "../domain/start-of-text.js";
import type { AgentToolResult } from "../domain/tool-outcome.js";
import type { ModelInput } from "./agent-service.js";

/*
 * Sizes are in characters, about four to a token. Every provider accepts more
 * than twice this much, but charges more for each token past 200,000.
 */
const TURN_RESULTS_LIMIT = 240_000;
const HISTORY_LIMIT = 400_000;
/** History is cut in steps, so its start rarely changes and stays cached. */
const HISTORY_STEP = 100_000;
/** What is left of a result once room is needed for newer ones. */
const SHORTENED_LENGTH = 500;
/** Even a full turn can see how a late call went. */
const MINIMUM_RESULT = 2_000;
const ERROR_LIMIT = 4_000;
/** Providers read an image at a fixed cost, however large the file is. */
const IMAGE_SIZE = 8_000;

const SHORTENED_NOTE =
  "… (Lumen left out the rest of this older result to make room. Call the tool again if you need it.)";
const DROPPED_NOTE =
  "Earlier parts of this conversation were left out because it is long. If the user refers to something you cannot see, say so and ask.";

/** Shares one turn's room between its tool results. */
export class TurnResultBudget {
  private remaining = TURN_RESULTS_LIMIT;

  /** Cuts a result that is too long to keep, and tells the model so. */
  fit(result: AgentToolResult): AgentToolResult {
    const text = JSON.stringify(result.data) ?? "";
    const limit = Math.max(MINIMUM_RESULT, this.remaining);
    this.remaining -= Math.min(text.length, limit);
    const shortError =
      result.error && result.error.length > ERROR_LIMIT
        ? { error: `${startOfText(result.error, ERROR_LIMIT)}…` }
        : {};
    if (text.length <= limit) return { ...result, ...shortError };
    return {
      ...result,
      ...shortError,
      data: {
        incomplete: `This result was too long. Only the first ${limit} of ${text.length} characters are here. Ask the tool for less, or for one part at a time, if you need the rest.`,
        start: startOfText(text, limit),
      },
    };
  }
}

function sizeOf(item: ModelInput): number {
  if (item.type === "function_call") return item.arguments.length;
  if (item.type === "function_call_output") return item.output.length;
  if (typeof item.content === "string") return item.content.length;
  return item.content.reduce(
    (size, part) =>
      size + (part.type === "input_text" ? part.text.length : IMAGE_SIZE),
    0,
  );
}

/**
 * Makes a long conversation fit. The oldest results are shortened first, then
 * the oldest entries are left out. Nothing saved is changed.
 */
export function fitHistory(items: readonly ModelInput[]): ModelInput[] {
  const total = items.reduce((size, item) => size + sizeOf(item), 0);
  if (total <= HISTORY_LIMIT) return [...items];
  let excess = Math.ceil((total - HISTORY_LIMIT) / HISTORY_STEP) * HISTORY_STEP;
  const shortened = items.map((item): ModelInput => {
    if (
      excess <= 0 ||
      item.type !== "function_call_output" ||
      item.output.length <= SHORTENED_LENGTH + SHORTENED_NOTE.length
    )
      return item;
    const output = startOfText(item.output, SHORTENED_LENGTH) + SHORTENED_NOTE;
    excess -= item.output.length - output.length;
    return { ...item, output };
  });
  let first = 0;
  // The newest entry is what the model has to answer.
  while (excess > 0 && first < shortened.length - 1) {
    const item = shortened[first];
    if (item) excess -= sizeOf(item);
    first += 1;
  }
  // Providers reject a result without the call it belongs to.
  while (shortened[first]?.type === "function_call_output") first += 1;
  return first === 0
    ? shortened
    : [{ role: "developer", content: DROPPED_NOTE }, ...shortened.slice(first)];
}
