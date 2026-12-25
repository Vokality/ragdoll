import { chooseOption } from "./select-helpers.ts";
import React, {
  act,
  StrictMode,
  createRef,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { Button, IconButton } from "../src/components/ui/button.tsx";
import { Field, type FieldControlProps } from "../src/components/ui/field.tsx";
import { TextInput, Textarea, Checkbox } from "../src/components/ui/input.tsx";
import { Select } from "../src/components/ui/select.tsx";
import { Switch } from "../src/components/ui/switch.tsx";
import "../src/styles/global.css";
import { mustElement, mustQuery } from "./fixture-fakes.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const root = createRoot(mustElement("root"));

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function fieldElement(
  props: Omit<ComponentProps<typeof Field>, "children">,
  renderControl: (control: FieldControlProps) => ReactNode,
): ReactElement {
  const fieldProps: ComponentProps<typeof Field> = {
    ...props,
    children: renderControl,
  };
  return React.createElement(Field, fieldProps);
}

const inputRef = createRef<HTMLInputElement>();
const textareaRef = createRef<HTMLTextAreaElement>();
const selectRef = createRef<HTMLButtonElement>();
const checkboxRef = createRef<HTMLInputElement>();
const buttonRef = createRef<HTMLButtonElement>();

let submissions = 0;
let actions = 0;
let changes = 0;
let checked = false;
let disabled = false;
let loading = false;
let error: string | null = "Name is required";
let text = "Sam";
let notes = "A note";
let option = "one";
let accepted = false;
let key = "";

const render = (): void =>
  root.render(
    React.createElement(
      StrictMode,
      null,
      React.createElement(
        "form",
        {
          onSubmit: (event) => {
            event.preventDefault();
            submissions++;
          },
        },
        fieldElement(
          {
            label: "Name",
            required: true,
            description: "Use your preferred name",
            error,
          },
          (control) =>
            React.createElement(
              "div",
              null,
              React.createElement(TextInput, {
                ...control,
                ref: inputRef,
                required: true,
                value: text,
                onChange: (event) => {
                  text = event.currentTarget.value;
                  render();
                },
              }),
              React.createElement(
                IconButton,
                {
                  "aria-label": "Clear name",
                  onClick: () => {
                    text = "";
                    render();
                  },
                },
                "×",
              ),
            ),
        ),
        fieldElement({ label: "Notes" }, (control) =>
          React.createElement(Textarea, {
            ...control,
            ref: textareaRef,
            value: notes,
            onChange: (event) => {
              notes = event.currentTarget.value;
              render();
            },
            onKeyDown: (event) => {
              key = event.key;
            },
          }),
        ),
        fieldElement(
          {
            label: "Choice",
            description: "Choose one",
            descriptionPosition: "before",
          },
          (control) =>
            React.createElement(Select, {
              ...control,
              ref: selectRef,
              value: option,
              name: "choice",
              options: [
                { value: "one", label: "One" },
                { value: "skip", label: "Unavailable", disabled: true },
                { value: "two", label: "Two" },
              ],
              disabled,
              onValueChange: (value) => {
                option = value;
                render();
              },
            }),
        ),
        React.createElement(
          "label",
          null,
          React.createElement(Checkbox, {
            ref: checkboxRef,
            checked: accepted,
            onChange: (event) => {
              accepted = event.currentTarget.checked;
              render();
            },
          }),
          "Accept",
        ),
        fieldElement({ label: "Check-ins" }, (control) =>
          React.createElement(Switch, {
            ...control,
            checked,
            disabled,
            "aria-label": "Check-ins",
            onCheckedChange: (value) => {
              checked = value;
              changes++;
              render();
            },
          }),
        ),
        React.createElement(
          Button,
          {
            ref: buttonRef,
            id: "action",
            className: "custom-action",
            variant: "primary",
            loading,
            loadingLabel: "Saving…",
            disabled,
            onClick: () => actions++,
          },
          "Save",
        ),
        React.createElement(Button, { id: "submit", type: "submit" }, "Submit"),
      ),
    ),
  );

const changeValue = async (
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> => {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (!setter) throw new Error("Missing value setter");
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(
      new Event("input", {
        bubbles: true,
      }),
    );
  });
};

const currentButton = (): HTMLButtonElement => {
  const element = buttonRef.current;
  if (!element) throw new Error("Missing action button ref");
  return element;
};

try {
  await act(async () => render());
  const input = inputRef.current;
  const textarea = textareaRef.current;
  const choice = selectRef.current;
  const checkbox = checkboxRef.current;
  if (!(
    input instanceof HTMLInputElement &&
    textarea instanceof HTMLTextAreaElement &&
    choice instanceof HTMLButtonElement &&
    checkbox instanceof HTMLInputElement &&
    buttonRef.current instanceof HTMLButtonElement
  )) {
    throw new Error("Refs must expose native elements");
  }
  const stableId = input.id;
  const inputLabel = input.labels?.[0];
  if (
    input.labels?.length !== 1 ||
    !inputLabel ||
    inputLabel.control !== input
  ) {
    throw new Error("Wrapped input lost its visible label");
  }
  check(
    mustQuery('[aria-label="Clear name"]').id !== input.id,
    "Adjacent icon must not acquire the field identity",
  );
  const described = (input.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id));
  check(
    described.length === 2 &&
      described.every(Boolean) &&
      described[1]?.textContent === error,
    "Hint and error must both describe the actual input",
  );
  check(
    input.getAttribute("aria-invalid") === "true" &&
      input.getAttribute("aria-required") === "true",
    "Required/error semantics did not reach the input",
  );
  inputLabel.click();
  check(
    document.activeElement === input,
    "Clicking label did not focus its wrapped control",
  );
  await changeValue(input, "Alex");
  await changeValue(textarea, "Updated note");
  const choiceDescribedBy = choice.getAttribute("aria-describedby");
  check(
    choice.role === "combobox" &&
      choice.labels[0]?.textContent === "Choice" &&
      (choiceDescribedBy
        ? document.getElementById(choiceDescribedBy)?.textContent
        : null) === "Choose one" &&
      !document.querySelector("select"),
    "Choice lost its custom trigger, label or hint",
  );
  await chooseOption(choice, "Two");
  check(
    choice.textContent === "Two" &&
      choice.getAttribute("aria-expanded") === "false" &&
      choice.form !== null &&
      new FormData(choice.form).get("choice") === "two" &&
      submissions === 0,
    "Choosing an option must update the form without submitting it",
  );
  await act(async () => checkbox.click());
  textarea.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  check(
    text === "Alex" &&
      notes === "Updated note" &&
      option === "two" &&
      accepted &&
      key === "Enter",
    "Native input/change/keyboard events were not forwarded",
  );
  error = null;
  await act(async () => render());
  check(
    inputRef.current === input &&
      input.id === stableId &&
      !input.hasAttribute("aria-invalid"),
    "Clearing an error remounted the input or left invalid state",
  );
  check(
    (input.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean)
      .length === 1 && !document.getElementById(`${stableId}-error`),
    "Cleared error left an orphaned description",
  );
  await chooseOption(choice, "Unavailable");
  check(option === "two", "Disabled choice changed the form");
  if (choice.ariaExpanded === "true") await act(async () => choice.click());
  const toggle = mustQuery<HTMLButtonElement>('[role="switch"]');
  check(
    toggle.getAttribute("aria-checked") === "false" &&
      toggle.labels.length === 1,
    "Switch must expose its state and label",
  );
  await act(async () => toggle.click());
  check(
    checked && changes === 1 && toggle.getAttribute("aria-checked") === "true",
    "Switch did not publish the next checked value",
  );
  await act(async () => currentButton().click());
  check(
    actions === 1 && submissions === 0,
    "Default button accidentally submitted the form",
  );
  loading = true;
  await act(async () => render());
  currentButton().click();
  check(
    actions === 1 &&
      currentButton().disabled &&
      currentButton().getAttribute("aria-busy") === "true",
    "Loading button allowed duplicate activation or lacked busy state",
  );
  check(
    currentButton().textContent === "Saving…" &&
      currentButton().querySelector('.spinner-sm[aria-hidden="true"]'),
    "Loading label or decorative spinner missing",
  );
  check(
    currentButton().classList.contains("btn-primary") &&
      currentButton().classList.contains("custom-action"),
    "Button discarded variant or caller styling",
  );
  loading = false;
  disabled = true;
  await act(async () => render());
  currentButton().click();
  toggle.click();
  choice.click();
  check(
    choice.disabled && choice.ariaExpanded === "false",
    "Disabled select opened",
  );
  check(
    actions === 1 && changes === 1 && currentButton().disabled,
    "Explicit disabled state was lost after loading finished",
  );
  disabled = false;
  await act(async () => render());
  await act(async () => mustElement<HTMLButtonElement>("submit").click());
  check(submissions === 1, "Explicit submit button lost form behavior");
  check(
    mustElement("root").scrollWidth <= 340,
    "Shared controls overflow compact layout",
  );
  await act(async () => root.unmount());
  check(
    inputRef.current === null && buttonRef.current === null,
    "Native refs were not cleared on unmount",
  );
  mustElement("result").textContent =
    "PASS: shared select, native refs/events, wrapped field labels and descriptions, error recovery, switch state, loading/disabled actions and form semantics";
} catch (caught) {
  mustElement("result").textContent =
    `FAIL: ${caught instanceof Error ? (caught.stack ?? caught.message) : String(caught)}`;
}
