import {
  slotActionRequestSchema,
  type SlotActionRequest,
} from "@vokality/ragdoll-extensions/slots";
import { expect, it } from "bun:test";
import { IPC_CHANNELS } from "../../shared/ipc.js";

it("declares a unique namespace and operation for each preload method", () => {
  const channels = Object.values(IPC_CHANNELS);
  expect(channels.every((channel) => /^[a-z]+:[a-z0-9-]+$/.test(channel))).toBe(
    true,
  );
  expect(new Set(channels).size).toBe(channels.length);
});

it("only a card submission can carry an answer across IPC", () => {
  const action: SlotActionRequest = {
    actionType: "panel-action",
    actionId: "next",
  };
  const answer: SlotActionRequest = {
    actionType: "answer-submit",
    actionId: "attempt-1",
    payload: "hello",
  };
  expect(slotActionRequestSchema.parse(action)).toEqual(action);
  expect(
    slotActionRequestSchema.safeParse({ ...action, payload: "unexpected" })
      .success,
  ).toBe(false);
  expect(
    slotActionRequestSchema.safeParse({
      actionType: "answer-submit",
      actionId: "attempt-1",
    }).success,
  ).toBe(false);
  expect(
    slotActionRequestSchema.safeParse({ ...answer, payload: "a".repeat(2001) })
      .success,
  ).toBe(false);
  expect(slotActionRequestSchema.parse(answer)).toEqual(answer);
});
