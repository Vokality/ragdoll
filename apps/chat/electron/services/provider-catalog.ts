import type { ModelProviderId } from "../../shared/model-provider.js";
import type { ModelProvider } from "./model-provider.js";
import {
  createResponsesProvider,
  type ResponsesFetch,
} from "./responses-provider.js";

const definitions = [
  {
    id: "openai",
    name: "OpenAI",
    model: "gpt-6.3-astra",
    apiKeyUrl: "https://platform.openai.com/api-keys",
    keyPlaceholder: "sk-...",
    baseURL: "https://api.openai.com/v1",
    replay: { preserveMessagePhases: true, requestEncryptedReasoning: false },
  },
  {
    id: "grok",
    name: "Grok",
    model: "grok-4.6",
    apiKeyUrl: "https://console.x.ai/",
    keyPlaceholder: "xai-...",
    baseURL: "https://api.x.ai/v1",
    replay: { preserveMessagePhases: false, requestEncryptedReasoning: true },
  },
] as const;

export function createModelProviders(
  fetch?: ResponsesFetch,
): ReadonlyMap<ModelProviderId, ModelProvider> {
  return new Map(
    definitions.map((definition) => [
      definition.id,
      createResponsesProvider(definition, fetch),
    ]),
  );
}
