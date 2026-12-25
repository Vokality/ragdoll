import { useId, type ReactElement } from "react";
import { FORM_TEXT_MAX_LENGTH } from "../form.js";
import type {
  ConfigField,
  ConfigSchema,
  ConfigValues,
} from "../types/config-schema.js";

type FieldValue = string | number | boolean;
/** Longer answers get a multi-line box. */
const MULTILINE_LENGTH = 200;

interface FieldProps {
  name: string;
  field: ConfigField;
  value: FieldValue | undefined;
  error?: string;
  disabled: boolean;
  onChange(value: FieldValue | undefined): void;
}

function FormField({
  name,
  field,
  value,
  error,
  disabled,
  onChange,
}: FieldProps) {
  const id = useId();
  const hint = field.description ? `${id}-hint` : undefined;
  const problem = error ? `${id}-error` : undefined;
  const control = {
    id,
    disabled,
    "data-field": name,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": [hint, problem].filter(Boolean).join(" ") || undefined,
  };
  const notes = (
    <>
      {field.description && (
        <p id={hint} className="slot-panel-field-description">
          {field.description}
        </p>
      )}
      {error && (
        <p id={problem} className="slot-panel-error">
          {error}
        </p>
      )}
    </>
  );
  if (field.type === "boolean")
    return (
      <div className="slot-panel-field">
        <label className="slot-panel-field-check">
          <input
            {...control}
            type="checkbox"
            checked={value === true}
            onChange={(event) => onChange(event.currentTarget.checked)}
          />
          <span className="slot-panel-field-label">{field.label}</span>
        </label>
        {notes}
      </div>
    );
  const text = {
    ...control,
    className: "slot-panel-input",
    "aria-required": field.required || undefined,
  };
  return (
    <div className="slot-panel-field">
      <label className="slot-panel-field-label" htmlFor={id}>
        {field.label}
        {!field.required && (
          <span className="slot-panel-field-optional"> (optional)</span>
        )}
      </label>
      {field.type === "select" ? (
        <select
          {...text}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.currentTarget.value || undefined)}
        >
          <option value="">Choose…</option>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : field.type === "number" ? (
        <input
          {...text}
          type="number"
          value={typeof value === "number" ? value : ""}
          placeholder={field.placeholder}
          min={field.min}
          max={field.max}
          step={field.step ?? "any"}
          onChange={(event) => {
            const next = event.currentTarget.valueAsNumber;
            onChange(Number.isNaN(next) ? undefined : next);
          }}
        />
      ) : field.type === "date" || field.type === "time" ? (
        <input
          {...text}
          type={field.type}
          value={typeof value === "string" ? value : ""}
          {...(field.type === "date" ? { min: field.min, max: field.max } : {})}
          onChange={(event) => onChange(event.currentTarget.value || undefined)}
        />
      ) : (field.maxLength ?? 0) > MULTILINE_LENGTH ? (
        <textarea
          {...text}
          value={typeof value === "string" ? value : ""}
          placeholder={field.placeholder}
          maxLength={field.maxLength}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      ) : (
        <input
          {...text}
          type="text"
          value={typeof value === "string" ? value : ""}
          placeholder={field.placeholder}
          maxLength={field.maxLength ?? FORM_TEXT_MAX_LENGTH}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
      {notes}
    </div>
  );
}

/** Controls for one form schema. The caller owns values and submission. */
export function FormFields({
  fields,
  values,
  errors,
  disabled,
  onChange,
}: {
  fields: ConfigSchema;
  values: ConfigValues;
  errors: Record<string, string>;
  disabled: boolean;
  onChange(key: string, value: FieldValue | undefined): void;
}): ReactElement[] {
  return Object.entries(fields).map(([key, field]) => (
    <FormField
      key={key}
      name={key}
      field={field}
      value={values[key]}
      error={errors[key]}
      disabled={disabled}
      onChange={(value) => onChange(key, value)}
    />
  ));
}
