import { chooseOption } from "./select-helpers.ts";
import {
  createFakeElectronAPI,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type {
  ConfigSchema,
  ExtensionConfigStatus,
} from "@vokality/ragdoll-extensions";
import { ExtensionManagementService } from "../src/application/extension-management-service.ts";
import { SetupService } from "../src/application/setup-service.ts";
import { SetupScreen } from "../src/screens/setup-screen.tsx";
import { ExtensionConfigModal } from "../src/components/extension-config-modal.tsx";
import "../src/styles/global.css";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const rootElement = mustElement("root");
const resultElement = mustElement("result");
const root = createRoot(rootElement);

function check(ok: unknown, message: string): void {
  if (!ok) throw new Error(message);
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

const setup = new SetupService(
  createFakeElectronAPI({
    getModelProviders: async () => [
      {
        id: "openai",
        name: "OpenAI",
        model: "gpt-6.3-astra",
        apiKeyUrl: "https://platform.openai.com/api-keys",
        keyPlaceholder: "sk-...",
        configured: false,
        selected: true,
      },
    ],
    validateApiKey: async () => ({
      valid: false,
      error: "Example validation failure",
    }),
    openExternal: async () => ({ success: true }),
  }),
);

try {
  await act(async () =>
    root.render(
      React.createElement(SetupScreen, {
        service: setup,
        onComplete: () => {},
        onBack: () => {},
        reportError: (error) => {
          throw error;
        },
      }),
    ),
  );
  const input = mustQuery<HTMLInputElement>("input:not([aria-hidden])");
  check(
    input.labels?.[0]?.textContent === "OpenAI API key",
    "Key field has no visible label",
  );
  await act(async () => {
    setInputValue(input, "sk-example-key-for-local-ui-test");
  });
  const reveal = mustQuery<HTMLButtonElement>('[aria-label="Show API key"]');
  check(
    reveal.tabIndex >= 0,
    "Reveal control is excluded from keyboard navigation",
  );
  await act(async () => reveal.click());
  check(
    input.type === "text" && reveal.getAttribute("aria-pressed") === "true",
    "Reveal state is incorrect",
  );
  await act(async () =>
    mustQuery<HTMLFormElement>("form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  check(
    document.querySelector("input:not([aria-hidden])") === input,
    "Validation failure recreated the input",
  );
  check(
    input.value === "sk-example-key-for-local-ui-test",
    "Validation failure erased input",
  );
  check(
    input.getAttribute("aria-invalid") === "true",
    "Invalid input is not announced",
  );
  const alert = mustQuery<HTMLElement>('[role="alert"]');
  check(
    input.getAttribute("aria-describedby")?.split(" ").includes(alert.id),
    "Error is not associated with the input",
  );
  const container = rootElement.firstElementChild;
  if (!(container instanceof HTMLElement))
    throw new Error("Missing setup container");
  check(
    [
      ...container.querySelectorAll("input:not([aria-hidden]), button, .card"),
    ].every((element) => {
      const bounds = element.getBoundingClientRect();
      const outer = container.getBoundingClientRect();
      return bounds.left >= outer.left && bounds.right <= outer.right;
    }),
    "Setup overflows horizontally",
  );
  check(
    mustQuery<HTMLCanvasElement>("canvas", container).getBoundingClientRect()
      .top >= 0,
    "Setup starts above its scrollable area",
  );
  await document.fonts.ready;
  const help = mustQuery<HTMLButtonElement>(
    ".setup-screen > button",
    container,
  );
  await Promise.all(
    help.getAnimations().map((animation) => animation.finished),
  );
  container.scrollTop = container.scrollHeight;
  check(
    help.getBoundingClientRect().bottom <=
      container.getBoundingClientRect().bottom,
    "Setup help is unreachable at compact height",
  );

  const pending = Promise.withResolvers<ConfigSchema>();
  let currentStatus: ExtensionConfigStatus = {
    isConfigured: false,
    missingFields: ["name", "count", "mode", "start", "alarm"],
    values: {},
  };
  const service = new ExtensionManagementService(
    createFakeElectronAPI({
      getConfigSchema: () => pending.promise,
      getConfigStatus: async () => currentStatus,
      setConfigValues: async (_extensionId, values) => {
        currentStatus = {
          isConfigured: true,
          missingFields: [],
          values,
        };
        return { success: true };
      },
      getOAuthState: async () => ({
        status: "disconnected",
        isAuthenticated: false,
      }),
    }),
  );
  await act(async () =>
    root.render(
      React.createElement(ExtensionConfigModal, {
        isOpen: true,
        onClose: () => {},
        extensionId: "example",
        extensionName: "Example",
        hasConfig: true,
        hasOAuth: true,
        service,
      }),
    ),
  );
  check(
    document.querySelector('[role="status"]')?.textContent ===
      "Loading settings…",
    "Configuration has no loading feedback",
  );
  check(
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Connect account",
    )?.disabled,
    "Connect is available before loading finishes",
  );
  await act(async () =>
    pending.resolve({
      name: {
        type: "string",
        label: "Name",
        description: "Your display name",
        required: true,
      },
      count: {
        type: "number",
        label: "Count",
        description: "Number of items",
        required: true,
      },
      mode: {
        type: "select",
        label: "Mode",
        description: "Choose a mode",
        required: true,
        options: [{ value: "daily", label: "Daily" }],
      },
      start: {
        type: "date",
        label: "Start",
        description: "The first day",
        required: true,
      },
      alarm: {
        type: "time",
        label: "Alarm",
        description: "When to ring",
        required: true,
      },
      enabled: {
        type: "boolean",
        label: "Enabled",
        description: "Enable this feature",
      },
    }),
  );
  for (const field of document.querySelectorAll<HTMLElement>(
    "input:not([aria-hidden]), [role=combobox], [role=switch]",
  )) {
    check(
      document.querySelector(`label[for="${field.id}"]`),
      "Configuration control has no label",
    );
    const describedBy = field.getAttribute("aria-describedby");
    check(
      describedBy && document.getElementById(describedBy),
      "Configuration description is not associated",
    );
  }
  check(
    !document.querySelector('[role="status"]'),
    "Loading feedback did not clear",
  );
  const colorProbe = document.createElement("span");
  document.body.append(colorProbe);
  const resolvedColor = (token: string): string => {
    colorProbe.style.color = `var(${token})`;
    return getComputedStyle(colorProbe).color;
  };
  const controls = [
    ...document.querySelectorAll<HTMLElement>(
      "input:not([aria-hidden]), [role=combobox]",
    ),
  ];
  check(controls.length === 5, "Missing configuration controls");
  const typed: Record<string, string> = {
    number: "3",
    date: "2027-01-08",
    time: "09:00",
  };
  for (const field of controls) {
    const label =
      field instanceof HTMLInputElement
        ? field.type
        : (field.getAttribute("role") ?? field.tagName);
    check(
      field.getAttribute("aria-invalid") === "true",
      `${label} does not announce its missing value`,
    );
    check(
      getComputedStyle(field).borderTopColor === resolvedColor("--error"),
      `${label} is missing its visible validation border`,
    );
    if (field.getAttribute("role") === "combobox") {
      await chooseOption(field, "Daily");
      continue;
    }
    if (!(field instanceof HTMLInputElement))
      throw new Error("Expected input control");
    await act(async () => {
      setInputValue(field, typed[field.type] ?? "daily");
    });
  }
  const save = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Save configuration",
  );
  if (!save) throw new Error("Missing Save configuration button");
  await act(async () => {
    // A programmatic click alone leaves keyboard focus on the combobox.
    save.focus();
    save.click();
  });
  for (const field of controls) {
    const label =
      field instanceof HTMLInputElement
        ? field.type
        : (field.getAttribute("role") ?? field.tagName);
    check(
      field.isConnected && field.getAttribute("aria-invalid") !== "true",
      `${label} retained its invalid state after saving`,
    );
    check(
      getComputedStyle(field).borderTopColor ===
        resolvedColor(field.matches(":hover") ? "--border-strong" : "--border"),
      `${label} did not restore its normal border after saving`,
    );
  }
  colorProbe.remove();
  resultElement.textContent =
    "PASS: compact setup, key validation recovery, keyboard reveal, configuration loading and labels, and string/number/select validation borders and recovery";
} catch (error) {
  resultElement.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  throw error;
} finally {
  await act(async () => root.unmount());
}
