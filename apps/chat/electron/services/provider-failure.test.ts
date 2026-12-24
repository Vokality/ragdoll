import { describe, expect, it } from "bun:test";
import { createModelProviders } from "./provider-catalog.js";
import type { ResponsesFetch } from "./responses-provider.js";

function openAI(fetch: ResponsesFetch) {
  const provider = createModelProviders(fetch).get("openai");
  if (!provider) throw new Error("Missing OpenAI");
  return provider;
}

function ask(fetch: ResponsesFetch) {
  const provider = openAI(fetch);
  return provider.sessions
    .create("fake", {
      model: provider.info.model,
      reasoningEffort: "low",
      maxOutputTokens: 100,
      maxToolRounds: 1,
      systemPrompt: "Test",
    })
    .respond({ input: [], tools: [], toolChoice: "auto" });
}

function refusal(status: number, code: string | null, message = "Details") {
  return async () =>
    Response.json(
      { error: { message, type: "error", param: null, code } },
      { status, headers: { "x-should-retry": "false" } },
    );
}

describe("provider failures", () => {
  it.each([
    [429, "credit_balance_exhausted", "out of credit"],
    [429, "insufficient_quota", "out of credit"],
    [429, null, "too many requests"],
    [401, null, "didn’t accept your API key"],
    [403, null, "won’t let this API key answer"],
    [400, "context_length_exceeded", "conversation is too long"],
    [404, "model_not_found", "can’t use the model"],
    [503, "server_is_overloaded", "having trouble right now"],
  ])("explains HTTP %d with code %p", async (status, code, explained) => {
    const failure = ask(refusal(status, code, "Request req_123 for org-abc"));
    await expect(failure).rejects.toThrow(explained);
    await expect(failure).rejects.not.toThrow(/\d{3}|org-abc/);
  });

  it("recognises a wrong key that is refused as a bad request", async () => {
    await expect(
      ask(refusal(400, null, "Incorrect API key provided: xa***yz.")),
    ).rejects.toThrow("didn’t accept your API key");
  });

  it("passes on the provider's reason when nothing more specific is known", async () => {
    await expect(
      ask(refusal(400, "invalid_image", "The image is damaged.")),
    ).rejects.toThrow(
      "OpenAI couldn’t answer this. It said: “The image is damaged.”",
    );
  });

  it("says when a connection drops part way through a reply", async () => {
    await expect(
      ask(
        async () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.error(new TypeError("terminated"));
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          ),
      ),
    ).rejects.toThrow("dropped before the reply finished");
  });

  it("explains a refused key check", async () => {
    await expect(
      openAI(refusal(401, "invalid_api_key")).validateKey("fake"),
    ).rejects.toThrow("didn’t accept your API key");
  });
});
