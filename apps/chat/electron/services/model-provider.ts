import type { ModelProviderInfo } from "../../shared/model-provider.js";
import type {
  AgentModelConfig,
  AgentResponseSessionFactory,
} from "./agent-service.js";
import type { WebSearchService } from "./web-search-service.js";

/** The app owns the agent loop; providers own inference, key validation and search. */
export interface ModelProvider {
  readonly info: Omit<ModelProviderInfo, "selected" | "configured">;
  readonly sessions: AgentResponseSessionFactory;
  validateKey(key: string): Promise<void>;
  createWebSearch(key: string, config: AgentModelConfig): WebSearchService;
}
