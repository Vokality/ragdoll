/** The start of a text, without half an emoji at its end, which is not valid text. */
export function startOfText(text: string, length: number): string {
  return text.slice(0, length).replace(/[\uD800-\uDBFF]$/, "");
}
