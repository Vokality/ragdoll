# Your first extension

Build a tool and an interactive card using [`examples/extension-weather`](https://github.com/Vokality/ragdoll/tree/main/examples/extension-weather). The example uses fixed readings so you can test without a network connection. Lumen’s preinstalled Weather companion uses a live forecast.

## Build the example

After [setting up the repository](../getting-started.md#relaunching-and-development), run from its root:

```bash
bun run build:libraries
bun run --filter @example/ragdoll-extension-weather build
bun run --filter @example/ragdoll-extension-weather test
bun run --filter @example/ragdoll-extension-weather typecheck
```

The example contributes a tool, a card and a [panel for the conversation](./conversation.md). Ask for sample readings for Paris and Tokyo, then open Weather. Each city has a **Switch units** button. The city ID identifies the section, so switching one city leaves the other unchanged. Both controls and tool calls update the same state for this session.

Building the example doesn't install it in Lumen. [Testing and distribution](./distribution.md) covers installation.

## Test a first-party package in Lumen

Use [Install from GitHub](./distribution.md#install-in-lumen) for an unlisted package with its own stable ID. You can test a public release before submitting it to the marketplace. Lumen reserves the four core IDs and eight preinstalled IDs for its own packages. To experiment with a fork, give it a distinct package name and extension ID.

The [Notes package](https://github.com/Vokality/ragdoll/tree/main/packages/ragdoll-extension-notes) demonstrates a list card and document card. The [Garden package](https://github.com/Vokality/ragdoll/tree/main/packages/ragdoll-extension-garden) demonstrates a marketplace extension with saved state.

## Create your package

Copy the example to a new directory under `examples/`. Rename the package, the descriptor ID and display name, the runtime ID and name, and the tools, and rewrite the tests for your domain. Keep the `workspace:*` framework dependency while you develop inside the monorepo, and run `bun install` so Bun picks up the new workspace.

A tools-only descriptor in `package.json` looks like this:

```json
{
  "ragdollExtension": {
    "id": "word-count",
    "name": "Word Count",
    "description": "Count whitespace-separated words",
    "entry": "./dist/index.js",
    "capabilities": ["tools"],
    "requiredCapabilities": [],
    "optionalCapabilities": [],
    "canDisable": true
  }
}
```

The descriptor is one field among many. Keep the example's ESM package fields, `exports`, build scripts, and TypeScript setup.

## Implement a tool

Replace `src/index.ts` with a factory like this one:

```ts
import {
  createExtension as defineExtension,
  type RagdollExtension,
} from "@vokality/ragdoll-extensions";

export function createExtension(): RagdollExtension {
  return defineExtension({
    id: "word-count",
    name: "Word Count",
    version: "1.0.0",
    requiredCapabilities: [],
    optionalCapabilities: [],
    tools: [
      {
        definition: {
          type: "function",
          function: {
            name: "countWords",
            description: "Count whitespace-separated words in supplied text.",
            parameters: {
              type: "object",
              properties: { text: { type: "string" } },
              required: ["text"],
            },
          },
        },
        handler: async (args) => {
          if (typeof args.text !== "string") {
            return { success: false, error: "text must be a string" };
          }
          const text = args.text.trim();
          return {
            success: true,
            data: { words: text === "" ? 0 : text.split(/\s+/u).length },
          };
        },
      },
    ],
  });
}
```

The JSON schema tells the model what arguments to send, but the model can still send something else, so the handler checks `text` before using it. Return the real result under `data`, or `success: false` with an `error`. The model doesn’t see other fields you add next to them. The example splits on whitespace, which is fine for a demo and wrong for languages that don't use spaces between words.

## Test it

Replace the copied weather tests with cases for empty text, whitespace-only text, normal input, and a missing or non-string `text`. Build and typecheck the new workspace with `bun run --filter <your-package-name>`.

For tools that change state, assert on the resulting state as well as the tool's return value. If a card button and a tool do the same thing, have both call one function so they can't drift apart.
