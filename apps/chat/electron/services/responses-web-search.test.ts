import { expect, it } from "bun:test";
import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import {
  ResponsesWebSearchService,
  type WebSearchResponse,
} from "./responses-web-search.js";

function response(): WebSearchResponse {
  return {
    status: "completed",
    error: null,
    incomplete_details: null,
    output: [
      {
        id: "search",
        type: "web_search_call",
        status: "completed",
        action: { type: "search", queries: ["NASA news"] },
      },
      {
        id: "message",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [
          {
            type: "output_text",
            text: "News from NASA.",
            annotations: [
              {
                type: "url_citation",
                url: "https://www.nasa.gov/",
                title: "NASA",
                start_index: 0,
                end_index: 15,
              },
            ],
          },
        ],
      },
    ],
  };
}
it("uses Responses live web search and extracts source annotations", async () => {
  const requests: ResponseCreateParamsNonStreaming[] = [];
  const service = new ResponsesWebSearchService(
    { model: "gpt-6.3-astra", reasoningEffort: "low" },
    {
      create: async (request) => {
        requests.push(request);
        return response();
      },
    },
  );
  expect(await service.search("NASA news")).toEqual({
    text: "News from NASA.",
    sources: [{ title: "NASA", url: "https://www.nasa.gov/" }],
  });
  expect(requests[0]).toMatchObject({
    model: "gpt-6.3-astra",
    reasoning: { effort: "low" },
    store: false,
    tool_choice: "required",
    tools: [{ type: "web_search" }],
    input: "NASA news",
  });
});
it("keeps the answer when a source has no title or cannot be opened", async () => {
  const result = response();
  const message = result.output.find((item) => item.type === "message");
  if (!message || message.content[0]?.type !== "output_text")
    throw new Error("Missing fixture");
  const cite = (url: string, title: string) => ({
    type: "url_citation" as const,
    url,
    title,
    start_index: 0,
    end_index: 1,
  });
  message.content[0].annotations = [
    cite("https://api.exchange.coinbase.com/ticker", ""),
    cite("https://x.ai/news", "1"),
    cite(
      "https://altcoinview.com/coin/bitcoin",
      "https://altcoinview.com/coin/bitcoin",
    ),
    cite("oai:finance", "Finance"),
    cite("not a link", "Broken"),
  ];
  const service = new ResponsesWebSearchService(
    { model: "gpt-6.3-astra", reasoningEffort: "low" },
    { create: async () => result },
  );
  expect((await service.search("price")).sources).toEqual([
    {
      url: "https://api.exchange.coinbase.com/ticker",
      title: "api.exchange.coinbase.com",
    },
    { url: "https://x.ai/news", title: "x.ai" },
    {
      url: "https://altcoinview.com/coin/bitcoin",
      title: "altcoinview.com",
    },
  ]);
});
it("rejects incomplete and empty searches and respects cancellation", async () => {
  let result = response();
  const service = new ResponsesWebSearchService(
    { model: "gpt-6.3-astra", reasoningEffort: "low" },
    { create: async () => result },
  );
  result = {
    ...response(),
    status: "incomplete",
    incomplete_details: { reason: "max_output_tokens" },
  };
  await expect(service.search("news")).rejects.toThrow("did not complete");
  result = { ...response(), output: [] };
  await expect(service.search("news")).rejects.toThrow("completed web search");
  result = response();
  const message = result.output.find((item) => item.type === "message");
  if (!message || message.content[0]?.type !== "output_text")
    throw new Error("Missing fixture");
  // OpenAI answers prices from a data feed that has no page to link to.
  message.content[0].annotations = [];
  expect(await service.search("bitcoin price")).toEqual({
    text: "News from NASA.",
    sources: [],
  });
  message.content[0].text = " ";
  await expect(service.search("news")).rejects.toThrow("no answer");
  const abort = new AbortController();
  abort.abort();
  await expect(service.search("news", abort.signal)).rejects.toThrow();
});
