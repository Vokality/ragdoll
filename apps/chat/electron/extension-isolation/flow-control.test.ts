import { afterEach, beforeEach, expect, it, jest } from "bun:test";
import { limitMessages, paceMessages } from "./flow-control.js";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

/** Both ends of one port. The app reads nothing until `deliver`. */
function connect() {
  const toApp: string[] = [];
  const received: string[] = [];
  let readApp: (text: string) => void = () => {};
  let readExtension: (text: string) => void = () => {};
  const app = limitMessages({
    send: (text) => readExtension(text),
    receive: (listener) => {
      readApp = listener;
    },
  });
  const extension = paceMessages({
    send: (text) => void toApp.push(text),
    receive: (listener) => {
      readExtension = listener;
    },
  });
  app.receive((text) => received.push(text));
  extension.receive(() => {});
  return {
    extension,
    toApp,
    received,
    deliver: () => {
      for (const text of toApp.splice(0)) readApp(text);
    },
  };
}

it("holds back a busy extension however long the app is busy", () => {
  const port = connect();
  const sent = Array.from({ length: 4_500 }, (_, index) => `{"${index}"}`);
  for (const text of sent) port.extension.send(text);
  // The app reads nothing for a while. The rest waits in the extension.
  jest.advanceTimersByTime(10_000);
  expect(port.toApp).toHaveLength(3_750);
  port.deliver();
  // 750 more are allowed each second.
  jest.advanceTimersByTime(500);
  expect(port.toApp).toHaveLength(375);
  jest.advanceTimersByTime(500);
  port.deliver();
  expect(port.received).toEqual(sent);
});

it("holds back large messages, and refuses one that is too large", () => {
  const port = connect();
  const large = "x".repeat(10_000_000);
  for (let index = 0; index < 3; index += 1) port.extension.send(large);
  expect(port.toApp).toHaveLength(2);
  port.deliver();
  jest.advanceTimersByTime(1_000);
  port.deliver();
  expect(port.received).toHaveLength(3);
  expect(() => port.extension.send("x".repeat(12_000_001))).toThrow(
    "too large",
  );
});
