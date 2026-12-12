import { citedResponse } from "./source-citation.js";
import { sourceCitationSchema } from "../../shared/conversation.js";
import { expect, it } from "bun:test";
it("separates legacy inline citations and deduplicates structured sources", () => {
  const source = { title: "NASA", url: "https://www.nasa.gov/" };
  expect(
    citedResponse("News.\nSource: [NASA](https://www.nasa.gov/)", [
      source,
      source,
    ]),
  ).toEqual({ content: "News.", sources: [source] });
  expect(citedResponse("News. Source: NASA update", [source])).toEqual({
    content: "News.",
    sources: [source],
  });
  expect(citedResponse("Hello")).toEqual({ content: "Hello" });
});
it("rejects source URLs that cannot be rendered as safe external links", () => {
  for (const url of [
    "javascript:alert(1)",
    "file:///tmp/example",
    "https://user:secret@example.com",
  ]) {
    expect(
      sourceCitationSchema.safeParse({ title: "Source", url }).success,
    ).toBe(false);
  }
});

it("citation normalization preserves Markdown examples and image syntax", () => {
  const content =
    "Example: `[docs](https://example.com)`\n\n```md\nSources:\n[docs](https://example.com)\n```\n\n![Diagram](https://example.com/image.png)";
  expect(citedResponse(content)).toEqual({ content });
});
