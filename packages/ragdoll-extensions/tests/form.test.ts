import { describe, expect, it } from "bun:test";
import { validateConfigValues } from "../src/types/config-schema.js";
import {
  FORM_TEXT_MAX_LENGTH,
  formFieldsSchema,
  initialFormValues,
  parseFormValues,
  toolInputRequestSchema,
} from "../src/form.js";
import {
  dispatchSlotAction,
  hydrateSlotState,
  serializeSlotState,
  slotActionRequestSchema,
  type ConfigSchema,
  type ConfigValues,
  type SlotState,
} from "../src/slots.js";

const fields: ConfigSchema = {
  title: { type: "string", label: "Title", required: true, maxLength: 10 },
  guests: { type: "number", label: "Guests", min: 1, max: 8, default: 2 },
  outside: { type: "boolean", label: "Outside" },
  meal: {
    type: "select",
    label: "Meal",
    options: [
      { value: "lunch", label: "Lunch" },
      { value: "dinner", label: "Dinner" },
    ],
  },
};

describe("form values", () => {
  it("starts from defaults and an unticked box", () => {
    expect(initialFormValues(fields)).toEqual({ guests: 2, outside: false });
  });

  it("trims text and drops blank optional answers and unknown keys", () => {
    expect(
      parseFormValues(fields, {
        title: "  Picnic ",
        meal: "",
        outside: true,
        hidden: "x",
      }),
    ).toEqual({ success: true, values: { title: "Picnic", outside: true } });
  });

  it("explains each invalid answer by field", () => {
    expect(
      parseFormValues(fields, { title: " ", guests: 9, meal: "breakfast" }),
    ).toEqual({
      success: false,
      errors: {
        title: "Title is required",
        guests: "Enter 8 or less",
        meal: "Choose an option",
      },
    });
  });
});

it("rejects forms that collect secrets, have no fields, or offer no choices", () => {
  expect(
    formFieldsSchema.safeParse({
      key: { type: "string", label: "Key", secret: true },
    }).success,
  ).toBe(false);
  expect(formFieldsSchema.safeParse({}).success).toBe(false);
  expect(
    formFieldsSchema.safeParse({
      pick: { type: "select", label: "Pick", options: [] },
    }).success,
  ).toBe(false);
  expect(
    toolInputRequestSchema.safeParse({ message: "Which day?", fields }).success,
  ).toBe(true);
});

it("drops a field's regular expression, which could freeze the app that tests it", () => {
  const { note } = formFieldsSchema.parse({
    note: { type: "string", label: "Note", pattern: "^(a+)+$" },
  });
  expect(note).toEqual({ type: "string", label: "Note" });
});

it("accepts only text fields the user can answer", () => {
  const text = (maxLength: number) =>
    formFieldsSchema.safeParse({
      note: { type: "string", label: "Note", maxLength },
    }).success;
  expect(text(FORM_TEXT_MAX_LENGTH)).toBe(true);
  expect(text(FORM_TEXT_MAX_LENGTH + 1)).toBe(false);
  expect(
    parseFormValues(
      { note: { type: "string", label: "Note" } },
      { note: "x".repeat(FORM_TEXT_MAX_LENGTH + 1) },
    ),
  ).toEqual({
    success: false,
    errors: { note: `Use at most ${FORM_TEXT_MAX_LENGTH} characters` },
  });
});

it("checks dates, their limits and times", () => {
  const when: ConfigSchema = {
    date: {
      type: "date",
      label: "Date",
      required: true,
      min: "2026-12-23",
      max: "2027-12-23",
      default: "2026-12-24",
    },
    time: { type: "time", label: "Time", required: true },
  };
  expect(formFieldsSchema.safeParse(when).success).toBe(true);
  expect(
    formFieldsSchema.safeParse({
      date: { type: "date", label: "Date", default: "tomorrow" },
    }).success,
  ).toBe(false);
  expect(initialFormValues(when)).toEqual({ date: "2026-12-24" });
  const values = { date: "2026-12-23", time: "15:00" };
  expect(parseFormValues(when, values)).toEqual({ success: true, values });
  const errors = (submitted: ConfigValues) => {
    const result = parseFormValues(when, submitted);
    return result.success ? {} : result.errors;
  };
  expect(errors({ date: "2026-12-22", time: "3 pm" })).toEqual({
    date: expect.stringMatching(/^Choose .*2026.* or later$/),
    time: "Choose a time",
  });
  expect(errors({ date: "2027-12-24" })).toEqual({
    date: expect.stringMatching(/^Choose .*2027.* or earlier$/),
    time: "Time is required",
  });
  expect(errors({ date: "2027-02-30", time: "15:00" })).toEqual({
    date: "Choose a date",
  });
});

it("checks settings with the same rules as forms", () => {
  expect(validateConfigValues(fields, { title: "Picnic" })).toEqual({
    success: true,
    data: { title: "Picnic", guests: 2 },
  });
  expect(
    validateConfigValues(fields, { title: "Picnic", guests: 9, meal: "tea" }),
  ).toEqual({
    success: false,
    error: "guests: Enter 8 or less; meal: Choose an option",
  });
});

it("submits a form through a remote host and validates against the owner's fields", async () => {
  const submitted: ConfigValues[] = [];
  const state: SlotState = {
    badge: null,
    visible: true,
    panel: {
      type: "form",
      title: "Plan",
      formId: "plan-1",
      fields,
      onSubmit: async (values) => {
        submitted.push(values);
      },
    },
  };
  const { panel } = hydrateSlotState(
    structuredClone(serializeSlotState(state)),
    (request) =>
      dispatchSlotAction(
        state,
        slotActionRequestSchema.parse(structuredClone(request)),
      ),
  );
  if (panel.type !== "form") throw new Error("Expected form");
  await panel.onSubmit?.({ title: "Picnic", guests: 3 });
  expect(submitted).toEqual([{ title: "Picnic", guests: 3 }]);
  await expect(panel.onSubmit?.({ guests: 3 })).rejects.toThrow(
    "Title is required",
  );
  await expect(
    dispatchSlotAction(state, {
      actionType: "form-submit",
      actionId: "stale",
      payload: { title: "Picnic" },
    }),
  ).rejects.toThrow("Action not found");
});
