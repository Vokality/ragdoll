import type { ComponentProps, ReactNode } from "react";
import { Icon } from "./icons";

export interface DisclosureProps extends ComponentProps<"details"> {
  summary: ReactNode;
}

/** Native details and summary with the app's caret in place of the triangle. */
export function Disclosure({
  summary,
  className,
  children,
  ...props
}: DisclosureProps) {
  return (
    <details
      {...props}
      className={["ui-disclosure", className].filter(Boolean).join(" ")}
    >
      <summary>
        <Icon name="next" size={12} />
        {summary}
      </summary>
      {children}
    </details>
  );
}
