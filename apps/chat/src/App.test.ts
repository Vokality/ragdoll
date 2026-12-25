import { describe, expect, it } from "bun:test";
import { AppService } from "./application/app-service";

describe("AppService startup state resolution", () => {
  it("returns setup-api-key when no key exists, ready when configured, and propagates startup errors for retry", async () => {
    let attempts = 0;
    const service = new AppService({
      hasApiKey: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("Storage unavailable");
        if (attempts === 2) return false;
        return true;
      },
    });

    await expect(service.resolveInitialState()).rejects.toThrow(
      "Storage unavailable",
    );
    expect(await service.resolveInitialState()).toBe("setup-api-key");
    expect(await service.resolveInitialState()).toBe("ready");
  });
});
