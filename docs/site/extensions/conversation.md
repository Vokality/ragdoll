# Working inside the conversation

An extension can show a live panel in the chat, ask the user a question, tell the model about its state and offer items to attach to a message. The [weather example](https://github.com/Vokality/ragdoll/tree/main/examples/extension-weather) and [Notes](https://github.com/Vokality/ragdoll/tree/main/packages/ragdoll-extension-notes) use these contracts.

## Show a panel in the chat

Contribute a view, then return its ID and parameters from a tool. Add `views` to the capabilities in `package.json`.

```ts
import {
  createSlotState,
  type ExtensionTool,
  type ExtensionView,
} from "@vokality/ragdoll-extensions";

const recipes = new Map([["soup", "Simmer for 20 minutes."]]);

export const recipeView: ExtensionView = {
  id: "recipe",
  label: "Recipe",
  icon: "notebook",
  open(params) {
    const body = typeof params === "string" ? recipes.get(params) : undefined;
    if (!body) return null;
    return createSlotState(
      {
        badge: null,
        visible: true,
        panel: { type: "document", title: "Recipe", body },
      },
      console.error,
    );
  },
};

export const showRecipe: ExtensionTool = {
  effect: "read",
  definition: {
    type: "function",
    function: {
      name: "recipes_show",
      description: "Show the soup recipe in the conversation.",
      parameters: { type: "object", properties: {} },
    },
  },
  handler: () => ({ success: true, view: { id: "recipe", params: "soup" } }),
};
```

Lumen saves only the ID and parameters. After a restart it calls `open` again, so check the parameters and return `null` when their subject is gone. Buttons and list items work as they do on a card.

## Ask the user a question

Return `inputRequired` with a message and up to 12 fields. Text answers can have up to 4,000 characters. Lumen shows a form and calls your handler again with the answer in `context.input.values`.

```ts
import type { ToolHandler } from "@vokality/ragdoll-extensions";

export const bookTable: ToolHandler = (_args, { input }) => {
  if (!input)
    return {
      success: false,
      inputRequired: {
        message: "How many people should I book for?",
        fields: {
          guests: { type: "number", label: "Guests", required: true, min: 1 },
        },
        submitLabel: "Book",
      },
    };
  return { success: true, data: { guests: input.values.guests } };
};
```

- Fields can be `string`, `number`, `boolean`, `select`, `date` or `time`. A date is a string such as `2027-01-08` and can have a `min` and `max`. A time is `15:00` on the user’s clock. Lumen 0.1.19 and earlier reject forms with `date` or `time` fields.
- Values already match your fields when they reach you.
- Put progress you need again in `state`. It comes back as `context.input.state`, even after a restart.
- Ask before you change anything, because the handler starts from the beginning.
- If the user skips the question, Lumen finishes the call as failed and your handler doesn’t run.
- Don’t ask for passwords or tokens. Secret fields are rejected. Use extension settings.

## Get approval before deleting something

Set `effect: "destructive"` on a tool that removes data or can’t be undone. Lumen asks the user before each call to an installed extension. Use `confirmation` to name what will be lost, for example “Delete the note “Trip plan”?”. The card lists the call’s other arguments under your question and leaves out generated UUIDs. Use `effect: "read"` for tools that change nothing. A tool with no `effect` counts as a write and runs without asking.

## Stop and show progress

`context.signal` aborts when the user presses Stop or the tool runs out of time. Pass it to `fetch` and check it in long loops. A tool that hasn’t stopped a second later is reported as failed. Call `context.reportProgress({ current: 3, total: 10, label: "Reading pages" })` to show how far along the work is. Each report gives the tool another 2 minutes.

## Tell the model what’s on screen

Lumen sends the open card and your state channels to the model at the start of each turn, so “finish the second one” works without another tool call. Give each channel a `description`, keep its state small and return only what helps the model. Lumen shortens each source to 2,000 characters.

Everything in an open card or a state channel goes to the user’s model provider. Keep secrets out of both.

## Offer items to attach

Contribute a reference provider so the user can type `@` and pick one of your items. Add `references` to the capabilities in `package.json`.

```ts
import {
  matchReferences,
  type ExtensionReferenceProvider,
} from "@vokality/ragdoll-extensions";

const recipes = [{ id: "soup", title: "Soup", body: "Simmer for 20 minutes." }];

export const recipeReferences: ExtensionReferenceProvider = {
  id: "recipes",
  label: "Recipes",
  icon: "notebook",
  search: (query) => matchReferences(recipes, query),
  read: (id) => {
    const recipe = recipes.find((candidate) => candidate.id === id);
    return recipe ? { title: recipe.title, text: recipe.body } : null;
  },
};
```

`search` has two seconds and `read` has five. Include the item’s ID in the text if the model may need it for one of your tools. Lumen keeps the first 8,000 characters.

## Open a card from a notification

Selecting a notification opens your card. If your extension has several cards, pass the right `slotId` to `host.notifications`.
