import type { ReactNode } from "react";
import { Icon } from "./icons";

interface NoticeProps {
  tone: "info" | "error";
  message: string;
  action?: ReactNode;
  className?: string;
}

export function Notice({ tone, message, action, className }: NoticeProps) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={["ui-notice", className].filter(Boolean).join(" ")}
      data-density="compact"
    >
      <Icon name={tone} />
      <span>{message}</span>
      {action}
    </div>
  );
}
