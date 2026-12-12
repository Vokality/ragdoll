import {
  type SourceCitation,
  sourceCitationSchema,
  type AgentResponse,
} from "../../shared/conversation.js";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { ToolResult } from "@vokality/ragdoll-extensions";

export interface AgentToolResult extends ToolResult {
  sources?: SourceCitation[];
}

/** Normalize old inline citations as well as structured search results. */
export function citedResponse(
  content: string,
  sources: readonly SourceCitation[] = [],
): AgentResponse {
  // Most saved messages are plain text. Skip the Markdown parser for them.
  if (!sources.length && !content.includes("[") && !content.includes("<"))
    return { content: content.trim() };
  const unique = new Map(sources.map((source) => [source.url, source]));
  // Parse Markdown so citation normalization never edits fenced/inline code or images.
  const tree = fromMarkdown(content);
  const removals: Array<{ start: number; end: number }> = [];
  type Node = (typeof tree.children)[number];
  const label = (node: Node): string =>
    "value" in node
      ? node.value
      : "children" in node
        ? node.children.map(label).join("")
        : "";
  const visit = (node: Node): void => {
    if (node.type === "link") {
      const parsed = sourceCitationSchema.safeParse({
        title: label(node),
        url: node.url,
      });
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (parsed.success && start !== undefined && end !== undefined) {
        unique.set(parsed.data.url, unique.get(parsed.data.url) ?? parsed.data);
        removals.push({ start, end });
        return;
      }
    }
    if ("children" in node) node.children.forEach(visit);
  };
  tree.children.forEach(visit);
  if (unique.size) {
    for (const node of tree.children) {
      if (node.type !== "paragraph") continue;
      for (const child of node.children) {
        if (child.type !== "text") continue;
        const start = child.position?.start.offset;
        const end = child.position?.end.offset;
        if (start !== undefined && end !== undefined) {
          const suffix = (
            end === content.length
              ? /(?:^|\s)Sources?:[^\n]*$/i
              : /(?:^|\n)Sources?:[ \t]*$/i
          ).exec(content.slice(start, end));
          if (suffix) removals.push({ start: start + suffix.index, end });
        }
      }
    }
  }
  let text = content;
  for (const { start, end } of removals.sort((a, b) => b.start - a.start))
    text = text.slice(0, start) + text.slice(end);
  return unique.size
    ? { content: text.trim(), sources: [...unique.values()] }
    : { content: text.trim() };
}
