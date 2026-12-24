import type {
  ToolCallOptions,
  ToolExecutionContext,
} from "../src/index.js";

/** What the registry passes to a tool, for tests that call its handler. */
export function toolContext(
  extensionId: string,
  options: ToolCallOptions = {},
): ToolExecutionContext {
  return {
    extensionId,
    signal: options.signal ?? new AbortController().signal,
    reportProgress: options.reportProgress ?? (() => undefined),
    ...(options.input ? { input: options.input } : {}),
    ...(options.metadata ? { metadata: options.metadata } : {}),
  };
}
