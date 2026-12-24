import { expect, it } from "bun:test";
import type { ModelInput } from "./agent-service.js";
import { fitHistory, TurnResultBudget } from "./replay-budget.js";

function step(id: number, length: number): ModelInput[] {
  return [
    {
      type: "function_call",
      call_id: `call-${id}`,
      name: "read",
      arguments: "{}",
    },
    {
      type: "function_call_output",
      call_id: `call-${id}`,
      output: "x".repeat(length),
    },
  ];
}
const said = (role: "user" | "assistant", content: string): ModelInput => ({
  role,
  content,
});
const length = (items: ModelInput[]) => JSON.stringify(items).length;

it("leaves an ordinary conversation as it is", () => {
  const items = [said("user", "Hello"), ...step(1, 30_000)];
  expect(fitHistory(items)).toEqual(items);
});

it("shortens the oldest results first and keeps every message", () => {
  const items = [
    said("user", "First question"),
    ...Array.from({ length: 12 }, (_, id) => step(id, 39_000)).flat(),
    said("user", "Latest question"),
  ];
  const fitted = fitHistory(items);
  expect(length(fitted)).toBeLessThan(410_000);
  expect(fitted).toHaveLength(items.length);
  expect(fitted[2]).toMatchObject({
    output: expect.stringContaining("Call the tool again if you need it"),
  });
  expect(fitted.at(-2)).toEqual(items.at(-2)!);
});

it("shortens a result without cutting an emoji in half", () => {
  const [call, result] = step(0, 0);
  const output = `${"x".repeat(499)}🌧️${"x".repeat(450_000)}`;
  const [, shortened] = fitHistory([
    call!,
    { ...result!, output } as ModelInput,
    said("user", "Latest question"),
  ]);
  expect(shortened).toMatchObject({
    output: expect.stringMatching(/^x{499}… \(/),
  });
});

it("leaves out the oldest entries when messages alone are too long, never splitting a call from its result", () => {
  const items = [
    ...Array.from({ length: 90 }, (_, id) => [
      said("user", `${id} ${"y".repeat(9_000)}`),
      ...step(id, 200),
    ]).flat(),
    said("user", "Latest question"),
  ];
  const fitted = fitHistory(items);
  expect(length(fitted)).toBeLessThan(420_000);
  expect(fitted[0]).toMatchObject({
    role: "developer",
    content: expect.stringContaining("left out"),
  });
  expect(fitted.at(-1)).toEqual(said("user", "Latest question"));
  const calls = new Set(
    fitted.flatMap((item) =>
      item.type === "function_call" ? [item.call_id] : [],
    ),
  );
  for (const item of fitted)
    if (item.type === "function_call_output")
      expect(calls.has(item.call_id)).toBe(true);
});

it("keeps the same start while a long conversation grows a little", () => {
  const items = Array.from({ length: 60 }, (_, id) =>
    said("user", `${id} ${"y".repeat(9_000)}`),
  );
  const before = fitHistory(items);
  const after = fitHistory([...items, said("assistant", "Short answer")]);
  expect(after.slice(0, before.length)).toEqual(before);
});

it("keeps one large result whole while the turn has room", () => {
  const drawing = { success: true, data: { shapes: "z".repeat(100_000) } };
  expect(new TurnResultBudget().fit(drawing)).toEqual(drawing);
});

it("cuts one huge result and says how much is missing", () => {
  const { data, success } = new TurnResultBudget().fit({
    success: true,
    data: { rows: "z".repeat(3_000_000) },
  });
  expect(success).toBe(true);
  expect(JSON.stringify(data).length).toBeLessThan(250_000);
  expect(data).toMatchObject({
    incomplete: expect.stringContaining("first 240000 of 3000011 characters"),
  });
});

it("gives later results less room once a turn has read a lot", () => {
  const budget = new TurnResultBudget();
  const total = Array.from({ length: 40 }, () =>
    budget.fit({ success: true, data: "z".repeat(39_000) }),
  ).reduce((size, result) => size + JSON.stringify(result).length, 0);
  expect(total).toBeLessThan(350_000);
});
