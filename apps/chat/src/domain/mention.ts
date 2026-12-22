/** The part of a draft that searches for an item: “@” and what follows it. */
export interface Mention {
  start: number;
  end: number;
  query: string;
}

const MENTION = /(?:^|\s)@((?:[^\s@][^\n@]{0,59})?)$/u;

export function findMention(text: string, caret: number): Mention | null {
  const query = MENTION.exec(text.slice(0, caret))?.[1];
  if (query === undefined) return null;
  return { start: caret - query.length - 1, end: caret, query };
}

/** Puts the item's title where the user was typing. */
export function completeMention(
  text: string,
  { start, end }: Mention,
  title: string,
): { text: string; caret: number } {
  const rest = text.slice(end);
  const before = `${text.slice(0, start)}${title}${rest.startsWith(" ") ? "" : " "}`;
  return {
    text: before + rest,
    caret: before.length + (rest.startsWith(" ") ? 1 : 0),
  };
}
