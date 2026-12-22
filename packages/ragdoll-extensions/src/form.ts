import { z } from "zod";
import type { JsonValue } from "./types/host-environment.js";
import {
  configFieldToZod,
  ConfigSchemaSchema,
  type ConfigField,
  type ConfigSchema,
  type ConfigValues,
} from "./types/config-schema.js";

const FORM_FIELD_LIMIT = 12;
export const FORM_TEXT_MAX_LENGTH = 4000;

/**
 * Fields for a form in a card or a question from a tool. They use the same
 * definitions as extension settings, except secrets: answers are saved with the
 * conversation and sent to the model.
 */
export const formFieldsSchema = ConfigSchemaSchema.superRefine(
  (fields, context) => {
    const entries = Object.entries(fields);
    if (entries.length < 1 || entries.length > FORM_FIELD_LIMIT)
      context.addIssue({
        code: "custom",
        message: `A form needs between 1 and ${FORM_FIELD_LIMIT} fields`,
      });
    for (const [key, field] of entries) {
      if ("secret" in field && field.secret)
        context.addIssue({
          code: "custom",
          path: [key],
          message:
            "Forms cannot collect secrets. Use the extension's settings instead.",
        });
      if (field.type === "select" && field.options.length === 0)
        context.addIssue({
          code: "custom",
          path: [key],
          message: "A choice needs at least one option",
        });
      if (field.type !== "string") continue;
      if ((field.maxLength ?? 0) > FORM_TEXT_MAX_LENGTH)
        context.addIssue({
          code: "custom",
          path: [key, "maxLength"],
          message: `Form answers can have at most ${FORM_TEXT_MAX_LENGTH} characters`,
        });
      if (field.pattern && !isPattern(field.pattern))
        context.addIssue({
          code: "custom",
          path: [key, "pattern"],
          message: "The pattern is not a valid regular expression",
        });
    }
  },
);

export const formValuesSchema = z.record(
  z.string().min(1),
  z.union([z.string().max(FORM_TEXT_MAX_LENGTH), z.number(), z.boolean()]),
);

export interface ToolInputRequest {
  /** What the user is being asked, in one or two sentences. */
  message: string;
  fields: ConfigSchema;
  submitLabel?: string;
  /** Private progress returned with the answer. The user never sees it. */
  state?: JsonValue;
}

/** Checks a question from an extension before a host saves and shows it. */
export const toolInputRequestSchema = z.strictObject({
  message: z.string().trim().min(1).max(500),
  fields: formFieldsSchema,
  submitLabel: z.string().trim().min(1).max(24).optional(),
  state: z.json().optional(),
});

/** Answers without their own limit still have to fit `formValuesSchema`. */
function answerSchema(field: ConfigField) {
  return configFieldToZod(
    field.type === "string"
      ? { ...field, maxLength: field.maxLength ?? FORM_TEXT_MAX_LENGTH }
      : field,
  );
}

function isPattern(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

export type FormSubmission =
  | { success: true; values: ConfigValues }
  | { success: false; errors: Record<string, string> };

/** The values a form shows before the user edits it. */
export function initialFormValues(fields: ConfigSchema): ConfigValues {
  const values: ConfigValues = {};
  for (const [key, field] of Object.entries(fields)) {
    if (field.default !== undefined) values[key] = field.default;
    else if (field.type === "boolean") values[key] = false;
  }
  return values;
}

/**
 * Check submitted values against their fields. Blank optional answers and
 * unknown keys are dropped. Errors are written for the person filling the form.
 */
export function parseFormValues(
  fields: ConfigSchema,
  submitted: ConfigValues,
): FormSubmission {
  const values: ConfigValues = {};
  const errors: Record<string, string> = {};
  for (const [key, field] of Object.entries(fields)) {
    const raw = submitted[key];
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (value === undefined || value === "") {
      if (field.required) errors[key] = `${field.label} is required`;
      continue;
    }
    const result = answerSchema(field).safeParse(value);
    if (result.success) values[key] = result.data;
    else errors[key] = result.error.issues[0]?.message ?? "Check this answer";
  }
  return Object.keys(errors).length
    ? { success: false, errors }
    : { success: true, values };
}
