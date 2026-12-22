import { useEffect, useId, useState } from "react";
import type { ReferenceSuggestion } from "../../shared/message-materials";
import { findMention, type Mention } from "../domain/mention";

const SEARCH_DELAY_MS = 80;

interface SearchResult {
  query: string;
  items: ReferenceSuggestion[];
}

export interface MentionList {
  id: string;
  mention: Mention;
  items: ReferenceSuggestion[];
  activeIndex: number;
  optionId(index: number): string;
  setActiveIndex(index: number): void;
  dismiss(): void;
}

/** Finds extension items while the user types “@” and part of a name. */
export function useMentions(
  text: string,
  caret: number,
  search: (query: string) => Promise<ReferenceSuggestion[]>,
): MentionList | null {
  const id = useId();
  const [result, setResult] = useState<SearchResult | null>(null);
  const [active, setActive] = useState({ query: "", index: 0 });
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const mention = findMention(text, caret);
  const query = mention?.query ?? null;

  // The next “@” starts over.
  if (query === null && result) setResult(null);
  if (query === null && dismissedAt !== null) setDismissedAt(null);
  if (query === null && active.index !== 0) setActive({ query: "", index: 0 });

  useEffect(() => {
    if (query === null) return;
    let current = true;
    const timer = setTimeout(() => {
      search(query).then(
        (items) => current && setResult({ query, items }),
        () => current && setResult({ query, items: [] }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, search]);

  if (!mention || !result || dismissedAt === mention.start) return null;
  // Several words with no match are a sentence, not a search.
  if (!result.items.length && /\s/u.test(mention.query)) return null;
  const last = result.items.length - 1;
  return {
    id,
    mention,
    items: result.items,
    optionId: (index) => `${id}-${index}`,
    activeIndex:
      active.query === result.query ? Math.min(active.index, last) : 0,
    setActiveIndex: (index) =>
      setActive({
        query: result.query,
        index: index < 0 ? last : index > last ? 0 : index,
      }),
    dismiss: () => setDismissedAt(mention.start),
  };
}
