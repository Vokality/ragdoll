import { describe, expect, it } from "bun:test";
import { OnScreenStore } from "./on-screen-store";

describe("OnScreenStore", () => {
  it("tracks monotonic load versions so slower loads never overwrite newer loads or pushes", async () => {
    const first = Promise.withResolvers<string>();
    const second = Promise.withResolvers<string>();
    const pending = [first.promise, second.promise];
    let listenCount = 0;
    let unlistenCount = 0;

    const store = new OnScreenStore<string>({
      initial: "idle",
      load: () => pending.shift() ?? Promise.resolve("latest"),
      listen: () => {
        listenCount += 1;
        return () => {
          unlistenCount += 1;
        };
      },
      canReplace: () => true,
      shouldReload: (state) => state !== "frozen",
    });

    const seen: string[] = [];
    const unsubscribe = store.subscribe("item-1", () => {
      seen.push(store.get("item-1"));
    });
    expect(listenCount).toBe(1);
    expect(store.get("item-1")).toBe("idle");

    // Start a second load before the first resolves.
    const secondLoad = store.load("item-1");
    second.resolve("newer");
    await secondLoad;
    first.resolve("stale");
    await Bun.sleep(0);

    expect(store.get("item-1")).toBe("newer");
    expect(seen).toEqual(["newer"]);

    // shouldReload skips frozen items
    store.set("item-1", "frozen");
    store.reload();
    await Bun.sleep(0);
    expect(store.get("item-1")).toBe("frozen");

    unsubscribe();
    expect(unlistenCount).toBe(1);
    expect(store.get("item-1")).toBe("idle");
  });
});
