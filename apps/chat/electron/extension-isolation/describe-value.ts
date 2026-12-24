/** Text for the log, from anything an extension may pass. It never throws. */
export function describeValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack ?? value.message;
  const parents: unknown[] = [];
  try {
    const json: string | undefined = JSON.stringify(
      value,
      function (this: unknown, _key, entry: unknown) {
        if (typeof entry === "bigint") return `${entry}n`;
        if (entry instanceof Error) return entry.message;
        if (typeof entry !== "object" || entry === null) return entry;
        while (parents.length > 0 && parents.at(-1) !== this) parents.pop();
        if (parents.includes(entry)) return "[Circular]";
        parents.push(entry);
        return entry;
      },
    );
    return json ?? String(value);
  } catch {
    return "[unreadable]";
  }
}
