import { chooseOption } from "./select-helpers.js";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { SetupScreen } from "../src/screens/setup-screen.tsx";
import "../src/styles/global.css";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = createRoot(document.getElementById("root"));
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
let providers = [
  {
    id: "openai",
    name: "OpenAI",
    model: "gpt-6.3-astra",
    apiKeyUrl: "https://platform.openai.com/api-keys",
    keyPlaceholder: "sk-...",
    selected: true,
    configured: true,
  },
  {
    id: "grok",
    name: "Grok",
    model: "grok-4.6",
    apiKeyUrl: "https://console.x.ai/",
    keyPlaceholder: "xai-...",
    selected: false,
    configured: true,
  },
];
const configured = [],
  selected = [],
  removed = [],
  opened = [];
let completed = 0;
let returned = 0;
let available = false;
const service = {
  listProviders: async () => (available ? structuredClone(providers) : []),
  configureApiKey: async (provider, key) => {
    configured.push({ provider, key });
    return { success: false, error: "Invalid API key" };
  },
  selectProvider: async (provider) => {
    selected.push(provider);
    return { success: true };
  },
  clearKey: async (provider) => {
    removed.push(provider);
    providers = providers.map((item) =>
      item.id === provider ? { ...item, configured: false } : item,
    );
    return { success: true };
  },
  openApiKeyPage: async (provider) => {
    opened.push(provider.apiKeyUrl);
    return { success: true };
  },
};
const click = async (text) => {
  const button = [...document.querySelectorAll("button")].find(
    (button) => button.textContent.trim() === text,
  );
  check(button, `Missing ${text}`);
  await act(async () => button.click());
};
try {
  await act(async () =>
    root.render(
      React.createElement(SetupScreen, {
        service,
        onComplete: () => completed++,
        onBack: () => returned++,
        reportError: (error) => {
          throw error;
        },
      }),
    ),
  );
  check(
    document.querySelector('[role="alert"]'),
    "Empty provider list left setup loading",
  );
  available = true;
  await click("Try again");
  const input = document.querySelector("input:not([aria-hidden])");
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(input, "sk-old-draft-123456789012345");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await chooseOption(
    document.querySelector("[role=combobox]"),
    "Grok · grok-4.6",
  );
  const grokInput = document.querySelector("input:not([aria-hidden])");
  check(
    grokInput.value === "",
    "Changing provider retained another provider's key draft",
  );
  check(
    grokInput.labels[0].textContent === "Grok API key",
    "Provider label did not update",
  );
  check(
    grokInput.placeholder === "xai-...",
    "Provider key hint did not update",
  );
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(grokInput, "xai-short");
    grokInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const grokHint = [...document.querySelectorAll("p")]
    .map((paragraph) => paragraph.textContent)
    .join("\n");
  check(
    grokHint.includes("xai-") && !grokHint.includes("sk-"),
    "Grok key hint used the OpenAI prefix",
  );
  check(
    document.querySelector("button[type=submit]")?.disabled === true,
    "Get Started accepted a short Grok key",
  );
  await click("Get your Grok API key");
  check(opened[0] === "https://console.x.ai/", "Help opened wrong provider");
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(grokInput, "xai-new-key-123456789012345");
    grokInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    document
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  check(configured[0]?.provider === "grok", "Submitted key to wrong provider");
  check(
    configured[0]?.key.startsWith("xai-"),
    "Grok key was rejected by an OpenAI prefix check",
  );
  check(
    completed === 0 && document.querySelector('[role="alert"]'),
    "Failed validation left setup",
  );
  await click("Back to chat");
  check(
    returned === 1 && completed === 0,
    "Going back reported a provider as ready",
  );
  check(
    grokInput.value === configured[0].key,
    "Failed validation discarded the key",
  );
  await click("Use saved Grok key");
  check(
    selected[0] === "grok" && completed === 1,
    "Saved provider could not be selected",
  );
  await click("Remove saved Grok key");
  check(removed.length === 0, "Removal skipped confirmation");
  await click("Remove Grok key?");
  check(
    removed[0] === "grok" && providers[0].configured,
    "Removal touched the other key",
  );
  check(
    ![...document.querySelectorAll("button")].some((button) =>
      button.textContent.includes("Use saved Grok"),
    ),
    "Removed key still offered",
  );
  const container = document.getElementById("root").firstElementChild;
  check(
    [...container.querySelectorAll("input:not([aria-hidden]),button")].every(
      (element) =>
        element.getBoundingClientRect().right <=
        container.getBoundingClientRect().right,
    ),
    "Provider setup overflows compact width",
  );
  await act(async () => root.unmount());
  document.getElementById("result").textContent =
    "PASS: Provider setup, validation, saved selection and isolated removal";
} catch (error) {
  document.getElementById("result").textContent = `FAIL: ${error.message}`;
  throw error;
}
