import type { SourceCitation } from "../../shared/conversation.js";

export interface WebSearchResult {
  text: string;
  sources: SourceCitation[];
}
export interface WebSearchService {
  search(query: string, signal?: AbortSignal): Promise<WebSearchResult>;
}
