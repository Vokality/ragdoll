import { chooseOption } from "./select-helpers.ts";
import {
  createFakeElectronAPI,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type {
  ModelProviderId,
  ModelProviderInfo,
  ProviderKey,
} from "../shared/model-provider.ts";
import { SetupService } from "../src/application/setup-service.ts";
import { SetupScreen } from "../src/screens/setup-screen.tsx";
import "../src/styles/global.css";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const rootElement = mustElement("root");
const resultElement = mustElement("result");
const root = createRoot(rootElement);

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  if (!setter) throw new Error("Missing HTMLInputElement value setter");
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

let providers: ModelProviderInfo[] = [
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
const configured: ProviderKey[] = [];
const selected: ModelProviderId[] = [];
const removed: ModelProviderId[] = [];
const opened: string[] = [];
let completed = 0;
let returned = 0;
let available = false;

const service = new SetupService(
  createFakeElectronAPI({
    getModelProviders: async () =>
      available ? structuredClone(providers) : [],
    validateApiKey: async ({ provider, key }) => {
      configured.push({ provider, key });
      return { valid: false, error: "Invalid API key" };
    },
    selectModelProvider: async (provider) => {
      selected.push(provider);
      return { success: true };
    },
    clearApiKey: async (provider) => {
      if (provider) {
        removed.push(provider);
        providers = providers.map((item) =>
          item.id === provider ? { ...item, configured: false } : item,
        );
      }
      return { success: true };
    },
    openExternal: async (url) => {
      opened.push(url);
      return { success: true };
    },
  }),
);

const click = async (text: string) => {
  const button = [...document.querySelectorAll("button")].find(
    (element) => element.textContent.trim() === text,
  );
  if (!button) throw new Error(`Missing ${text}`);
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
  const input = mustQuery<HTMLInputElement>("input:not([aria-hidden])");
  await act(async () => {
    setInputValue(input, "sk-old-draft-123456789012345");
  });
  await chooseOption(
    mustQuery<HTMLElement>("[role=combobox]"),
    "Grok · grok-4.6",
  );
  const grokInput = mustQuery<HTMLInputElement>("input:not([aria-hidden])");
  check(
    grokInput.value === "",
    "Changing provider retained another provider's key draft",
  );
  check(
    grokInput.labels?.[0]?.textContent === "Grok API key",
    "Provider label did not update",
  );
  check(
    grokInput.placeholder === "xai-...",
    "Provider key hint did not update",
  );
  await act(async () => {
    setInputValue(grokInput, "xai-short");
  });
  const grokHint = [...document.querySelectorAll("p")]
    .map((paragraph) => paragraph.textContent)
    .join("\n");
  check(
    grokHint.includes("xai-") && !grokHint.includes("sk-"),
    "Grok key hint used the OpenAI prefix",
  );
  check(
    mustQuery<HTMLButtonElement>("button[type=submit]").disabled === true,
    "Get Started accepted a short Grok key",
  );
  await click("Get your Grok API key");
  check(opened[0] === "https://console.x.ai/", "Help opened wrong provider");
  await act(async () => {
    setInputValue(grokInput, "xai-new-key-123456789012345");
  });
  await act(async () =>
    mustQuery<HTMLFormElement>("form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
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
    grokInput.value === configured[0]?.key,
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
    removed[0] === "grok" && providers[0]?.configured,
    "Removal touched the other key",
  );
  check(
    ![...document.querySelectorAll("button")].some((button) =>
      button.textContent.includes("Use saved Grok"),
    ),
    "Removed key still offered",
  );
  const container = rootElement.firstElementChild;
  if (!(container instanceof HTMLElement))
    throw new Error("Missing setup container");
  check(
    [...container.querySelectorAll("input:not([aria-hidden]),button")].every(
      (element) =>
        element.getBoundingClientRect().right <=
        container.getBoundingClientRect().right,
    ),
    "Provider setup overflows compact width",
  );
  await act(async () => root.unmount());
  resultElement.textContent =
    "PASS: Provider setup, validation, saved selection and isolated removal";
} catch (error) {
  resultElement.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  throw error;
}
