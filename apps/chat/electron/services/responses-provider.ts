import OpenAI, { APIError } from "openai";
import type { ClientOptions } from "openai";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";
import type { ModelProvider } from "./model-provider.js";
import { ProviderFailure, toProviderFailure } from "./provider-failure.js";
import { ResponsesSession, type ReplayPolicy } from "./responses-session.js";
import { ResponsesWebSearchService } from "./responses-web-search.js";

export type ResponsesFetch = ClientOptions["fetch"];

type ResponsesProviderDefinition = ModelProvider["info"] & {
  baseURL: string;
  replay: ReplayPolicy;
};

/** Report a connection that drops part way through a reply. */
async function* readStream(
  stream: AsyncIterable<ResponseStreamEvent>,
  provider: string,
): AsyncGenerator<ResponseStreamEvent> {
  try {
    yield* stream;
  } catch (error) {
    throw error instanceof APIError
      ? toProviderFailure(error, provider)
      : new ProviderFailure("interrupted", provider, { cause: error });
  }
}

/** Shared protocol adapter for providers implementing the Responses API. */
export function createResponsesProvider(
  { baseURL, replay, ...info }: ResponsesProviderDefinition,
  fetch?: ResponsesFetch,
): ModelProvider {
  const client = (apiKey: string) => new OpenAI({ apiKey, baseURL, fetch });
  const explained = async <T>(request: Promise<T>): Promise<T> => {
    try {
      return await request;
    } catch (error) {
      throw toProviderFailure(error, info.name);
    }
  };
  return {
    info,
    sessions: {
      create: (key, config) => {
        const api = client(key);
        return new ResponsesSession(
          config,
          {
            stream: async (params, signal) =>
              readStream(
                await explained(api.responses.create(params, { signal })),
                info.name,
              ),
          },
          replay,
          info.name,
        );
      },
    },
    async validateKey(key) {
      await explained(client(key).models.list());
    },
    createWebSearch(key, config) {
      const api = client(key);
      return new ResponsesWebSearchService(config, {
        create: (request, signal) =>
          explained(api.responses.create(request, { signal })),
      });
    },
  };
}
