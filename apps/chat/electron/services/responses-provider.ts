import OpenAI from "openai";
import type { ClientOptions } from "openai";
import type { ModelProvider } from "./model-provider.js";
import { ResponsesSession, type ReplayPolicy } from "./responses-session.js";
import { ResponsesWebSearchService } from "./responses-web-search.js";

export type ResponsesFetch = ClientOptions["fetch"];

type ResponsesProviderDefinition = ModelProvider["info"] & {
  baseURL: string;
  replay: ReplayPolicy;
};

/** Shared protocol adapter for providers implementing the Responses API. */
export function createResponsesProvider(
  { baseURL, replay, ...info }: ResponsesProviderDefinition,
  fetch?: ResponsesFetch,
): ModelProvider {
  const client = (apiKey: string) => new OpenAI({ apiKey, baseURL, fetch });
  return {
    info,
    sessions: {
      create: (key, config) => {
        const api = client(key);
        return new ResponsesSession(
          config,
          {
            stream: (params, signal) =>
              api.responses.create(params, { signal }),
          },
          replay,
        );
      },
    },
    async validateKey(key) {
      await client(key).models.list();
    },
    createWebSearch(key, config) {
      const api = client(key);
      return new ResponsesWebSearchService(config, {
        create: (request, signal) => api.responses.create(request, { signal }),
      });
    },
  };
}
