import type { ReferenceItem } from "./types.js";

/**
 * Keep the items that contain every word of the query, in the order given but
 * with title matches first. An empty query keeps them all.
 */
export function matchReferences(
  items: readonly ReferenceItem[],
  query: string,
): ReferenceItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const contains = (text: string) => {
    const value = text.toLowerCase();
    return words.every((word) => value.includes(word));
  };
  const titles: ReferenceItem[] = [];
  const others: ReferenceItem[] = [];
  for (const item of items) {
    if (contains(item.title)) titles.push(item);
    else if (contains(`${item.title} ${item.detail ?? ""}`)) others.push(item);
  }
  return [...titles, ...others];
}
