import type { ComponentProps } from "react";

export type TextInputProps = Omit<ComponentProps<"input">, "type"> & {
  type?:
    | "text"
    | "password"
    | "email"
    | "url"
    | "tel"
    | "search"
    | "number"
    | "date"
    | "time";
};

export function TextInput({
  type = "text",
  className,
  ...props
}: TextInputProps) {
  return (
    <input
      {...props}
      className={["ui-input", className].filter(Boolean).join(" ")}
      type={type}
    />
  );
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      {...props}
      className={["ui-input", className].filter(Boolean).join(" ")}
    />
  );
}

export function Checkbox({
  className,
  ...props
}: Omit<ComponentProps<"input">, "type">) {
  return (
    <input
      {...props}
      className={["ui-checkbox", className].filter(Boolean).join(" ")}
      type="checkbox"
    />
  );
}
