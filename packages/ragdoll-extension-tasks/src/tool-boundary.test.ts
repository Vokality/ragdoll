import { expect, it } from "bun:test";
import { createExtension } from "./index.js";
import { createTestHost } from "../../ragdoll-extensions/tests/test-host.js";
import { toolContext } from "../../ragdoll-extensions/tests/tool-context.js";

it("rejects malformed arguments before invoking domain handlers", async () => {
  const { host, writes } = createTestHost(["storage", "logger", "timers"]);
  const runtime = await createExtension().activate(host, {
    instanceId: "boundary-test",
    createdAt: 0,
  });
  const tools = runtime.tools ?? [];
  const before = writes();
  for (const { name, args } of [
    { name: "addTask", args: { text: 42 } },
    { name: "addTask", args: { text: "task", status: "invalid" } },
    {
      name: "updateTaskStatus",
      args: { taskId: "id", status: "blocked", blockedReason: 12 },
    },
    { name: "setActiveTask", args: { taskId: false } },
    { name: "removeTask", args: {} },
    { name: "addTask", args: { text: "task", reminder: { time: "3 pm" } } },
    { name: "setTaskReminder", args: { taskId: "id", date: "tomorrow" } },
    { name: "removeTaskReminder", args: {} },
  ]) {
    const tool = tools.find((entry) => entry.definition.function.name === name);
    if (!tool) throw new Error(`Missing tool: ${name}`);
    const validation = await tool.validate?.(args);
    expect(validation?.valid).toBe(false);
    expect(validation?.retryable).toBe(true);
    const result = await tool.handler(args, toolContext("tasks"));
    expect(result).toEqual({
      success: false,
      error: validation?.error,
      retryable: true,
    });
  }
  expect(writes()).toBe(before);
  await runtime.dispose?.();
});
