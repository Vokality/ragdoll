import type { ToolExecutionContext } from "../src/index.js";

/** What the registry passes to a tool, for tests that call its handler. */
export function toolContext(extensionId: string): ToolExecutionContext {
  return {
    extensionId,
    signal: new AbortController().signal,
    reportProgress: () => undefined,
  };
}
