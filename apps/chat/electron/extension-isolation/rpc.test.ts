import { expect, it } from "bun:test";
import { z } from "zod";
import { connectRpcPorts } from "../test-support/rpc-ports.js";
import {
  MAX_INBOUND_CALLS,
  MAX_MESSAGE_LENGTH,
  RpcPeer,
  type RpcMethod,
} from "./rpc.js";

const echo: RpcMethod<string, string> = {
  name: "echo",
  params: z.string(),
  result: z.string(),
};

it("rejects oversized outbound messages, drops oversized inbound payloads, and settles huge thrown errors", async () => {
  const [leftPort, rightPort] = connectRpcPorts();
  const unreadable: unknown[] = [];
  const left = new RpcPeer(leftPort, (error) => unreadable.push(error));
  const right = new RpcPeer(rightPort, (error) => unreadable.push(error));
  right.serve(echo, (text) => {
    if (text === "throw-huge")
      throw new Error(`huge:${"x".repeat(MAX_MESSAGE_LENGTH + 1)}`);
    return text;
  });

  await expect(
    left.call(echo, "x".repeat(MAX_MESSAGE_LENGTH)),
  ).rejects.toThrow("too large to send");

  leftPort.send("x".repeat(MAX_MESSAGE_LENGTH + 1));
  await Bun.sleep(0);
  expect(unreadable).toHaveLength(1);

  await expect(left.call(echo, "throw-huge")).rejects.toThrow(/^huge:x+/);
  expect(await left.call(echo, "ok")).toBe("ok");
});

it("caps concurrent inbound calls instead of letting a flood pile up", async () => {
  const [leftPort, rightPort] = connectRpcPorts();
  const left = new RpcPeer(leftPort, () => {});
  const right = new RpcPeer(rightPort, () => {});
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  right.serve(echo, async (text) => {
    await gate;
    return text;
  });

  const calls = Array.from({ length: MAX_INBOUND_CALLS + 10 }, (_, i) =>
    left.call(echo, String(i)),
  );
  const settled = Promise.allSettled(calls);
  await Bun.sleep(0);
  release();
  const results = await settled;
  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  expect(fulfilled).toHaveLength(MAX_INBOUND_CALLS);
  expect(rejected).toHaveLength(10);
});

it("does not send a result frame after the peer is closed", async () => {
  const [leftPort, rawRightPort] = connectRpcPorts();
  let sentAfterClose = 0;
  let closed = false;
  const rightPort = {
    send(text: string) {
      if (closed) sentAfterClose += 1;
      rawRightPort.send(text);
    },
    receive: rawRightPort.receive,
  };
  const left = new RpcPeer(leftPort, () => {});
  const right = new RpcPeer(rightPort, () => {});
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  right.serve(echo, async (text) => {
    await gate;
    return text;
  });

  const pending = left.call(echo, "late");
  void pending.catch(() => {});
  await Bun.sleep(0);

  closed = true;
  right.close(new Error("ended"));
  release();
  await Bun.sleep(0);

  expect(sentAfterClose).toBe(0);
  left.close(new Error("done"));
});
