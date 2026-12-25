import { expect, it } from "bun:test";
import { companionHost } from "../../ragdoll-extensions/tests/companion-host.js";
import { createExtension } from "./index.js";
it("serializes watering and distinct rewards, ignores duplicate completions across reloads", async () => {
  const host = companionHost({
    onMilestone: (receive) => {
      deliveries.push(
        () => receive({ kind: "focus", id: "one" }),
        () => receive({ kind: "review", id: "one" }),
      );
      return () => {
        deliveries.length = 0;
      };
    },
  });
  const deliveries: Array<() => Promise<void>> = [];
  const first = await host.start(createExtension());
  expect(first.scenePanel().status?.tone).toBe("active");
  const water = first.scenePanel().actions?.[0]?.onClick;
  await Promise.all([
    water?.(),
    water?.(),
    ...deliveries.map((send) => send()),
  ]);
  expect(first.scenePanel().scene).toMatchObject({
    counter: { value: 1 },
    focusId: "Daisy",
  });
  expect(first.scenePanel().status?.tone).toBe("success");
  await first.stop?.();
  expect(deliveries).toHaveLength(0);
  const next = await host.start(createExtension());
  await Promise.all(deliveries.map((send) => send()));
  expect(next.scenePanel().scene.counter.value).toBe(1);
  expect(next.scenePanel().actions?.[0]?.disabled).toBe(true);
  await next.stop?.();
});

it("keeps chosen flower order and previous growth, and rejects delayed planting actions", async () => {
  const host = companionHost();
  host.saved.set("state", { growth: 2, recent: [] });
  const first = await host.start(createExtension());
  const stale = first
    .scenePanel()
    .actions?.find((a) => a.id === "plant-2-Marigold");
  await first
    .scenePanel()
    .actions?.find((a) => a.id === "plant-2-Violet")
    ?.onClick();
  expect(first.scenePanel().scene.focusId).toBe("Rose");
  await first
    .scenePanel()
    .actions?.find((a) => a.id === "water")
    ?.onClick();
  await expect(stale?.onClick()).rejects.toThrow();
  await first.stop?.();
  const restored = await host.start(createExtension());
  expect(restored.scenePanel().scene).toMatchObject({
    focusId: "Violet",
    counter: { value: 1 },
  });
  expect(restored.scenePanel().scene.subjects.map((s) => s.art)).toEqual([
    "flower",
    "soil",
    "seedling",
    "soil",
    "soil",
  ]);
  await restored.stop?.();
});

it("allows a new seedling at zero progress and carries flower totals into the next meadow", async () => {
  const host = companionHost();
  const first = await host.start(createExtension());
  await first
    .scenePanel()
    .actions?.find((a) => a.id === "plant-0-Cosmos")
    ?.onClick();
  expect(first.scenePanel().scene.focusId).toBe("Cosmos");
  await first.stop?.();
  host.saved.set("state", { growth: 15, recent: [] });
  const full = await host.start(createExtension());
  expect(
    full.scenePanel().scene.subjects.every((s) => s.art === "flower"),
  ).toBe(true);
  await full
    .scenePanel()
    .actions?.find((a) => a.id === "water")
    ?.onClick();
  expect(full.scenePanel().status?.label).toBe("Meadow 2");
  expect(full.scenePanel().scene.counter.value).toBe(5);
  expect(full.scenePanel().scene.subjects[0]?.art).toBe("sprout");
  await full.stop?.();
});

it("exposes get_garden as read-only, waters via water_garden, and rejects corrupt state", async () => {
  const host = companionHost();
  const started = await host.start(createExtension());
  const getGarden = started.tools.find(
    (t) => t.definition.function.name === "get_garden",
  );
  expect(getGarden?.effect).toBe("read");
  expect((await started.runTool("get_garden", {})).data).toMatchObject({
    wateredToday: false,
  });
  expect((await started.runTool("water_garden", {})).data).toMatchObject({
    wateredToday: true,
  });
  await started.stop?.();

  const corrupt = companionHost();
  corrupt.saved.set("state", { growth: -5, recent: "bad" });
  await expect(corrupt.start(createExtension())).rejects.toThrow();
});
