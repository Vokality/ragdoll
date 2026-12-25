import { APIConnectionError, APIError, APIUserAbortError } from "openai";

/** Why a model provider could not answer. */
export type ProviderFailureReason =
  | "billing"
  | "blocked"
  | "connection"
  | "history"
  | "interrupted"
  | "key"
  | "model"
  | "outage"
  | "permission"
  | "rate-limit"
  | "rejected"
  | "too-long";

// https://developers.openai.com/api/docs/guides/error-codes
const reasonsByCode = new Map<string, ProviderFailureReason>([
  ["credit_balance_exhausted", "billing"],
  ["insufficient_quota", "billing"],
  ["organization_spend_limit_exceeded", "billing"],
  ["project_spend_limit_exceeded", "billing"],
  ["api_key_spend_limit_exceeded", "billing"],
  ["organization_usage_limit_exceeded", "billing"],
  ["rate_limit_exceeded", "rate-limit"],
  ["slow_down", "rate-limit"],
  ["context_length_exceeded", "history"],
  ["server_error", "outage"],
  ["server_is_overloaded", "outage"],
]);

const messages: Record<
  ProviderFailureReason,
  (provider: string, detail: string) => string
> = {
  billing: (provider) =>
    `Your ${provider} account is out of credit or has reached its spending limit. Check billing in your ${provider} account, then try again.`,
  blocked: (provider) =>
    `${provider} stopped this reply because of its content rules. Try asking another way.`,
  connection: (provider) =>
    `Lumen couldn’t reach ${provider}. Check your internet connection, then try again.`,
  history: (provider) =>
    `This conversation is too long for ${provider} to read. Send a shorter message or a smaller file, or clear the conversation in Settings.`,
  interrupted: (provider) =>
    `The connection to ${provider} dropped before the reply finished. Try again.`,
  key: (provider) =>
    `${provider} didn’t accept your API key. Enter it again in Settings, under AI provider.`,
  model: (provider) =>
    `Your ${provider} account can’t use the model Lumen needs. Check your ${provider} account, or choose another provider in Settings.`,
  outage: (provider) =>
    `${provider} is having trouble right now. Try again in a few minutes.`,
  permission: (provider) =>
    `${provider} won’t let this API key answer here. Check the key’s permissions in your ${provider} account.`,
  "rate-limit": (provider) =>
    `${provider} is getting too many requests from your account. Wait a minute, then try again.`,
  rejected: (provider, detail) =>
    detail
      ? `${provider} couldn’t answer this. It said: “${detail}”`
      : `${provider} couldn’t answer this. Try asking another way.`,
  "too-long": () =>
    "The reply was too long to finish. Ask for a shorter answer, or for one part at a time.",
};

/** A provider problem, worded for the person who has to act on it. */
export class ProviderFailure extends Error {
  override readonly name = "ProviderFailure";
  readonly reason: ProviderFailureReason;

  constructor(
    reason: ProviderFailureReason,
    provider: string,
    { detail = "", cause }: { detail?: string; cause?: unknown } = {},
  ) {
    super(messages[reason](provider, detail), { cause });
    this.reason = reason;
  }

  /** A failure the provider reported by code inside a response. */
  static fromCode(
    code: string | null | undefined,
    provider: string,
    detail?: string,
  ): ProviderFailure {
    return new ProviderFailure(
      reasonsByCode.get(code ?? "") ?? "rejected",
      provider,
      { detail },
    );
  }
}

function reasonFor(error: APIError): ProviderFailureReason {
  if (error instanceof APIConnectionError) return "connection";
  const known =
    reasonsByCode.get(error.code ?? "") ?? reasonsByCode.get(error.type ?? "");
  if (known) return known;
  const { status } = error;
  if (status === 401) return "key";
  // xAI answers 400, not 401, when a key is wrong.
  if (status === 400 && /api key/i.test(error.message)) return "key";
  if (status === 403) return "permission";
  if (status === 404) return "model";
  if (status === 429) return "rate-limit";
  if (status !== undefined && status >= 500) return "outage";
  return "rejected";
}

/** Reword an SDK error. Cancellation and errors from elsewhere pass through. */
export function toProviderFailure(error: unknown, provider: string): unknown {
  if (!(error instanceof APIError) || error instanceof APIUserAbortError)
    return error;
  return new ProviderFailure(reasonFor(error), provider, {
    detail: error.message.replace(/^\d{3} /, ""),
    cause: error,
  });
}
