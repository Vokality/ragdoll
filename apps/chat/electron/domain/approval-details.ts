import { z } from "zod";
import type { ApprovalRequest } from "../../shared/tool-input.js";

const DETAIL_LIMIT = 12;
const VALUE_LENGTH = 600;
const INITIALISMS = new Map(
  ["API", "HTML", "ID", "IDs", "PDF", "URI", "URL", "URLs"].map((word) => [
    word.toLowerCase(),
    word,
  ]),
);
const generatedIdSchema = z.uuid();
const argumentTitlesSchema = z.object({
  properties: z.record(
    z.string(),
    z.object({ title: z.string().trim().min(1).optional().catch(undefined) }),
  ),
});

/** Turn a name from code into words: `dueDate` and `due_date` read “Due date”. */
export function readableLabel(name: string): string {
  const words = name
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
    .split(/[\s_\-.]+/u)
    .filter(Boolean)
    .map((word) => INITIALISMS.get(word.toLowerCase()) ?? word.toLowerCase());
  const [first] = words;
  if (!first) return name;
  words[0] = first[0]?.toUpperCase() + first.slice(1);
  return words.join(" ");
}

/** Every value a call sends, written the way a person would. */
function readableValue(value: unknown): string {
  if (typeof value === "string") return value || "Empty";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value === null || value === undefined) return "None";
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    const nested = value.some((item) => typeof item === "object" && item);
    return value.map(readableValue).join(nested ? "\n" : ", ");
  }
  if (typeof value === "object")
    return (
      Object.entries(value)
        .map(([name, item]) => `${readableLabel(name)}: ${readableValue(item)}`)
        .join("\n") || "None"
    );
  return String(value);
}

/**
 * Leave out generated IDs once the question itself names the item. They tell the
 * user nothing, and every other argument still appears.
 */
export function withoutGeneratedIds(
  args: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).filter(
      ([, value]) => !generatedIdSchema.safeParse(value).success,
    ),
  );
}

/**
 * Show what a call sends, so approval never rests on a tool's own summary.
 * Labels come from the titles in the tool's input schema when it has them.
 */
export function approvalDetails(
  args: Record<string, unknown>,
  inputSchema?: unknown,
): ApprovalRequest["details"] {
  const titles = argumentTitlesSchema.safeParse(inputSchema).data?.properties;
  const entries = Object.entries(args);
  const labels = new Set<string>();
  const details = entries.slice(0, DETAIL_LIMIT).map(([name, argument]) => {
    const readable = titles?.[name]?.title ?? readableLabel(name);
    const label = labels.has(readable) ? name : readable;
    labels.add(label);
    const value = readableValue(argument);
    return {
      label,
      value:
        value.length > VALUE_LENGTH
          ? `${value.slice(0, VALUE_LENGTH)}… (${value.length - VALUE_LENGTH} more characters)`
          : value,
    };
  });
  if (entries.length > DETAIL_LIMIT)
    details.push({
      label: "More",
      value: `${entries.length - DETAIL_LIMIT} more values are not shown`,
    });
  return details;
}
