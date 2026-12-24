import type {
  SerializedListPanelItem,
  SerializedPanelConfig,
} from "@vokality/ragdoll-extensions";
import { startOfText } from "./start-of-text.js";

const SOURCE_LIMIT = 2_000;
const TOTAL_LIMIT = 8_000;

/** One thing the user can see or an extension reports, described for the model. */
export interface LiveContextSource {
  label: string;
  json: string;
}

function describeItem(item: SerializedListPanelItem) {
  return {
    label: item.label,
    detail: item.sublabel,
    status: item.status,
    checked: item.checkable ? item.checked : undefined,
    progress: item.progress,
  };
}

/** What the user can read on a panel, without its layout or actions. */
export function describePanel(panel: SerializedPanelConfig) {
  const frame = {
    title: panel.title,
    status: panel.status?.label,
    progress: panel.progress,
  };
  switch (panel.type) {
    case "list":
      return {
        ...frame,
        items: panel.items?.map(describeItem),
        sections: panel.sections?.map(({ title, items }) => ({
          title,
          items: items.map(describeItem),
        })),
      };
    case "document":
      return { ...frame, body: panel.body };
    case "cards":
      return {
        ...frame,
        front: panel.card.front,
        // The answer stays hidden from the model while it is hidden from the user.
        ...(panel.card.face === "back"
          ? { back: panel.card.back, result: panel.result?.title }
          : { awaitingAnswer: true }),
      };
    case "grid":
      return {
        ...frame,
        columns: panel.columns,
        cells: panel.cells.map(({ label, sublabel, status }) => ({
          label,
          detail: sublabel,
          status,
        })),
        result: panel.result?.title,
      };
    case "form":
      return {
        ...frame,
        message: panel.message,
        fields: Object.values(panel.fields).map(({ label }) => label),
      };
    case "canvas":
      return { ...frame, elements: panel.document.elements.length };
    case "scene":
      return {
        ...frame,
        counter: panel.scene.counter,
        subjects: panel.scene.subjects.map(({ id, label, detail }) => ({
          label,
          detail,
          selected: id === panel.scene.focusId,
        })),
      };
  }
}

/**
 * One line of JSON for each source, in order of importance. Each source and the
 * whole are limited so a busy extension cannot crowd out the conversation.
 */
export function formatLiveContext(
  sources: readonly LiveContextSource[],
): string {
  const lines: string[] = [];
  let remaining = TOTAL_LIMIT;
  for (const [index, { label, json }] of sources.entries()) {
    const text =
      json.length > SOURCE_LIMIT
        ? `${startOfText(json, SOURCE_LIMIT)}… (shortened)`
        : json;
    const line = `${JSON.stringify(label)}: ${text}`;
    if (line.length > remaining) {
      lines.push(`(${sources.length - index} more not included)`);
      break;
    }
    remaining -= line.length;
    lines.push(line);
  }
  return lines.join("\n");
}
