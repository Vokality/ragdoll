// SVG 2 path grammar, https://www.w3.org/TR/SVG/paths.html#PathDataBNF
// Parse in one pass. Flags are single digits, even when adjacent to a coordinate.
const arity = new Map(
  Object.entries({
    M: 2,
    L: 2,
    H: 1,
    V: 1,
    C: 6,
    S: 4,
    Q: 4,
    T: 2,
    A: 7,
    Z: 0,
  }),
);

export function validPath(data: string): boolean {
  const number = /[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/y;
  const whitespace = /[ \t\r\n]*/y;
  let i = 0;
  function skipSpace() {
    whitespace.lastIndex = i;
    whitespace.exec(data);
    i = whitespace.lastIndex;
  }
  skipSpace();
  if (data[i]?.toUpperCase() !== "M") return false;
  while (i < data.length) {
    const command = data.charAt(i++).toUpperCase();
    const count = arity.get(command);
    if (count === undefined) return false;
    skipSpace();
    if (count === 0) continue;
    let position = 0;
    do {
      if (position && data[i] === ",") {
        i++;
        skipSpace();
      }
      const arg = position % count;
      if (command === "A" && (arg === 3 || arg === 4)) {
        if (data[i] !== "0" && data[i] !== "1") return false;
        i++;
      } else {
        number.lastIndex = i;
        const match = number.exec(data);
        if (!match || !Number.isFinite(Math.fround(Number(match[0]))))
          return false;
        i = number.lastIndex;
      }
      position++;
      skipSpace();
    } while (i < data.length && !arity.has(data.charAt(i).toUpperCase()));
    if (position % count !== 0) return false;
  }
  return true;
}
