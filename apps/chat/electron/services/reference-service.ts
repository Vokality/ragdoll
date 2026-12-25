import type { ExtensionReferenceProvider } from "@vokality/ragdoll-extensions";
import { z } from "zod";
import type {
  MessageReference,
  ReferenceSuggestion,
  ReferenceTarget,
} from "../../shared/message-materials.js";
import { startOfText } from "../domain/start-of-text.js";
import type { ServiceLogger } from "./service-logger.js";

const SEARCH_TIMEOUT_MS = 2_000;
const READ_TIMEOUT_MS = 5_000;
const SUGGESTIONS_PER_PROVIDER = 6;
const TEXT_LIMIT = 8_000;

export interface ReferenceSource {
  getReferenceProviders(): {
    extensionId: string;
    provider: ExtensionReferenceProvider;
  }[];
}

const itemSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1),
  detail: z.string().optional(),
});
const contentSchema = z
  .object({ title: z.string().trim().min(1), text: z.string() })
  .nullable();

/** Settles when the signal aborts, even if the extension ignores it. */
function withSignal<T>(
  operation: (signal: AbortSignal) => Promise<T> | T,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve()
      .then(() => operation(signal))
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * Titles that start with the query come first, then titles with a word that
 * does. Otherwise “@port” would offer “Renew passport” before “Portuguese”.
 */
function bestMatchesFirst(
  suggestions: ReferenceSuggestion[],
  query: string,
): ReferenceSuggestion[] {
  const typed = query.trim().toLowerCase();
  if (!typed) return suggestions;
  const rank = ({ title }: ReferenceSuggestion) => {
    const value = title.toLowerCase();
    if (value.startsWith(typed)) return 0;
    return value.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(typed))
      ? 1
      : 2;
  };
  return [...suggestions].sort((a, b) => rank(a) - rank(b));
}

/** Finds and reads the extension items a user can add to a message. */
export class ReferenceService {
  private readonly source: ReferenceSource;
  private readonly logger: ServiceLogger;

  constructor(source: ReferenceSource, logger: ServiceLogger) {
    this.source = source;
    this.logger = logger;
  }

  /** A provider that fails or is slow is left out rather than failing them all. */
  async search(query: string): Promise<ReferenceSuggestion[]> {
    const signal = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
    const results = await Promise.all(
      this.source
        .getReferenceProviders()
        .map(async ({ extensionId, provider }) => {
          try {
            const found: unknown = await withSignal(
              (abort) => provider.search(query, abort),
              signal,
            );
            return z
              .array(itemSchema)
              .parse(found)
              .slice(0, SUGGESTIONS_PER_PROVIDER)
              .map(({ id, title, detail }) => ({
                extensionId,
                providerId: provider.id,
                itemId: id,
                title,
                ...(detail ? { detail } : {}),
                label: provider.label,
                icon: provider.icon,
              }));
          } catch (error) {
            this.logger.warn(
              `[${extensionId}] Could not search '${provider.id}'`,
              error,
            );
            return [];
          }
        }),
    );
    return bestMatchesFirst(results.flat(), query);
  }

  /** Rejects with a message for the user when the item cannot be read. */
  async read(
    { extensionId, providerId, itemId }: ReferenceTarget,
    signal: AbortSignal,
  ): Promise<MessageReference & { text: string }> {
    const provider = this.source
      .getReferenceProviders()
      .find(
        (entry) =>
          entry.extensionId === extensionId && entry.provider.id === providerId,
      )?.provider;
    if (!provider)
      throw new Error(
        "The extension for an item you mentioned is off. Turn it on, or remove the item.",
      );
    let content: z.infer<typeof contentSchema>;
    try {
      content = contentSchema.parse(
        await withSignal(
          (abort) => provider.read(itemId, abort),
          AbortSignal.any([signal, AbortSignal.timeout(READ_TIMEOUT_MS)]),
        ),
      );
    } catch (error) {
      signal.throwIfAborted();
      this.logger.error(
        `[${extensionId}] Could not read '${providerId}'`,
        error,
      );
      throw new Error(
        `Lumen couldn’t read an item from ${provider.label}. Try again, or remove it.`,
        { cause: error },
      );
    }
    if (!content)
      throw new Error(
        `An item you mentioned from ${provider.label} no longer exists. Remove it and send again.`,
      );
    const { title, text } = content;
    return {
      title,
      label: provider.label,
      icon: provider.icon,
      text:
        text.length > TEXT_LIMIT
          ? `${startOfText(text, TEXT_LIMIT)}\n(Shortened. Use the extension’s tools to read the rest.)`
          : text,
    };
  }
}
