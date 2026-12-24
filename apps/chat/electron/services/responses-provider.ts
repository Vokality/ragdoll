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

/** For a reply to begin once the request has arrived. The client tries again twice. */
const REPLY_START_MS = 45_000;
/** The slowest upload to wait for, 0.5 Mbit/s. Each request holds the chat's images. */
const UPLOAD_CHARACTERS_PER_MS = 64;
/** Between two parts of a reply. Providers send one every few seconds. */
const REPLY_STALL_MS = 90_000;
const KEY_CHECK_MS = 15_000;
const WEB_SEARCH_MS = 120_000;

/** Report a connection that drops, or goes quiet, part way through a reply. */
async function* readStream(
  stream: AsyncIterable<ResponseStreamEvent>,
  provider: string,
  stalled: AbortController,
  stallMs: number,
): AsyncGenerator<ResponseStreamEvent> {
  const watch = () => setTimeout(() => stalled.abort(), stallMs);
  let timer = watch();
  try {
    for await (const event of stream) {
      clearTimeout(timer);
      yield event;
      timer = watch();
    }
  } catch (error) {
    throw error instanceof APIError && !stalled.signal.aborted
      ? toProviderFailure(error, provider)
      : new ProviderFailure("interrupted", provider, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

/** Shared protocol adapter for providers implementing the Responses API. */
export function createResponsesProvider(
  { baseURL, replay, ...info }: ResponsesProviderDefinition,
  fetch?: ResponsesFetch,
  stallMs = REPLY_STALL_MS,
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
            stream: async (params, signal) => {
              const stalled = new AbortController();
              return readStream(
                await explained(
                  api.responses.create(params, {
                    signal: AbortSignal.any([
                      stalled.signal,
                      ...(signal ? [signal] : []),
                    ]),
                    timeout:
                      REPLY_START_MS +
                      Math.ceil(
                        JSON.stringify(params).length /
                          UPLOAD_CHARACTERS_PER_MS,
                      ),
                  }),
                ),
                info.name,
                stalled,
                stallMs,
              );
            },
          },
          replay,
          info.name,
        );
      },
    },
    async validateKey(key) {
      await explained(
        client(key).models.list({ timeout: KEY_CHECK_MS, maxRetries: 0 }),
      );
    },
    createWebSearch(key, config) {
      const api = client(key);
      return new ResponsesWebSearchService(config, {
        create: (request, signal) =>
          explained(
            api.responses.create(request, {
              signal,
              timeout: WEB_SEARCH_MS,
              maxRetries: 1,
            }),
          ),
      });
    },
  };
}
