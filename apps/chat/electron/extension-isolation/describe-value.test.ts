import { expect, it } from "bun:test";
import { describeValue } from "./describe-value.js";

it("describes anything an extension may log", () => {
  const shared = { id: 1 };
  const loop: Record<string, unknown> = { name: "loop", a: shared, b: shared };
  loop.self = loop;
  expect(describeValue("plain")).toBe("plain");
  expect(describeValue(undefined)).toBe("undefined");
  expect(describeValue(10n)).toBe('"10n"');
  expect(describeValue(loop)).toBe(
    '{"name":"loop","a":{"id":1},"b":{"id":1},"self":"[Circular]"}',
  );
  expect(describeValue({ cause: new Error("offline") })).toBe(
    '{"cause":"offline"}',
  );
  expect(describeValue(new Error("offline"))).toContain("offline");
  expect(
    describeValue({
      get broken() {
        throw new Error("no");
      },
    }),
  ).toBe("[unreadable]");
});
