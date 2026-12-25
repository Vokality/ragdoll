import {
  createExtension as defineExtension,
  localDay,
  watchLocalTime,
  openLocalState,
  validatedTool,
  type Milestone,
  z,
  type ExtensionHostEnvironment,
  type ExtensionRuntimeContribution,
  type RagdollExtension,
} from "@vokality/ragdoll-extensions";
import {
  createSlotState,
  type SlotState,
  type SceneSubject,
} from "@vokality/ragdoll-extensions/slots";

const id = "garden";
export function createExtension(): RagdollExtension {
  return defineExtension({
    id,
    name: "Virtual garden",
    version: "0.4.1",
    description: "Grow a tiny garden by watering and finishing activities",
    requiredCapabilities: ["storage", "logger", "timers"],
    optionalCapabilities: ["dailyActivity", "lifecycle"],
    createRuntime,
  });
}

const flower = z.enum(["Rose", "Daisy", "Violet", "Marigold", "Cosmos"]);
type Flower = z.infer<typeof flower>;
const colors: Record<Flower, SceneSubject["hue"]> = {
  Rose: "rose",
  Daisy: "cream",
  Violet: "violet",
  Marigold: "gold",
  Cosmos: "peach",
};
const steps = 3;
const artByStep = ["seedling", "sprout", "bud", "flower"] as const;
const gardenSize = steps * flower.options.length;
const orderSchema = z
  .array(flower)
  .length(flower.options.length)
  .refine((values) => new Set(values).size === values.length);
const gardenSchema = z.strictObject({
  growth: z.int().nonnegative(),
  watered: z.iso.date().optional(),
  recent: z.array(z.string()).max(1024),
  order: orderSchema.default(() => [...flower.options]),
});

function meadow(growth: number, order: Flower[]) {
  const plot = growth === 0 ? 0 : ((growth - 1) % gardenSize) + 1;
  const active = Math.min(Math.floor(plot / steps), order.length - 1);
  const focusId: Flower = order[active] ?? "Rose";
  // The current plant can be replaced until it earns its first step.
  const nextIndex = Math.ceil(plot / steps);
  const subjects = flower.options.map((label): SceneSubject => {
    const index = order.indexOf(label);
    const progress = plot - index * steps;
    const art =
      progress < 0
        ? "soil"
        : (artByStep[Math.min(progress, steps)] ?? "flower");
    const canPick = index > nextIndex;
    const detail =
      progress >= steps
        ? "In full bloom"
        : progress >= 0
          ? steps -
            progress +
            (progress === steps - 1 ? " step" : " steps") +
            " to bloom"
          : canPick
            ? "Ready to plant"
            : "Next after " + focusId;
    const actionId =
      label === focusId
        ? "water"
        : canPick
          ? "plant-" + growth + "-" + label
          : undefined;
    return { id: label, label, hue: colors[label], art, detail, actionId };
  });
  const changed = order[Math.max(0, Math.ceil(plot / steps) - 1)] ?? focusId;
  return { plot, subjects, focusId, changed, nextIndex };
}

async function createRuntime(
  host: ExtensionHostEnvironment,
): Promise<ExtensionRuntimeContribution> {
  const store = await openLocalState(host, id, gardenSchema, {
    growth: 0,
    recent: [],
    order: [...flower.options],
  });
  const activity = host.dailyActivity;
  function garden() {
    const { growth, watered, order } = store.get();
    const { plot, focusId, nextIndex } = meadow(growth, order);
    const flowers = Math.floor(growth / steps);
    const next =
      plot === gardenSize
        ? "Next up · a new meadow"
        : focusId + " · " + (steps - (plot % steps)) + " more to bloom";
    return {
      growth,
      flowers,
      plot,
      next,
      nextPlant: order[nextIndex] ?? null,
      wateredToday: watered === localDay(),
    };
  }
  async function water() {
    await store.update((old) =>
      old.watered === localDay()
        ? old
        : { ...old, growth: old.growth + 1, watered: localDay() },
    );
  }
  async function reward(event: Milestone) {
    const key = event.kind + ":" + event.id;
    await store.update((old) =>
      old.recent.includes(key)
        ? old
        : {
            ...old,
            growth: old.growth + 1,
            recent: [...old.recent.slice(-1023), key],
          },
    );
  }
  async function plant(label: Flower, revision: number) {
    await store.update((old) => {
      const { nextIndex } = meadow(old.growth, old.order);
      if (old.growth !== revision || old.order.indexOf(label) <= nextIndex)
        throw new Error("The meadow has changed. Choose a new spot.");
      const order = [...old.order];
      const index = order.indexOf(label);
      const displaced = order[nextIndex];
      if (!displaced)
        throw new Error("The meadow has changed. Choose a new spot.");
      order[index] = displaced;
      order[nextIndex] = label;
      return { ...old, order };
    });
  }
  function card(): SlotState {
    const { flowers, growth, wateredToday } = garden();
    const { subjects, focusId, plot, changed } = meadow(
      growth,
      store.get().order,
    );
    const number = Math.max(1, Math.ceil(growth / gardenSize));
    const hour = new Date().getHours();
    return {
      visible: true,
      badge: null,
      panel: {
        type: "scene",
        title: "Virtual garden",
        status: {
          label:
            "Meadow " +
            number +
            (plot === gardenSize ? " · In full bloom" : ""),
          tone: wateredToday ? "success" : "active",
        },
        scene: {
          sky: activity?.sky?.getSnapshot() ?? "clear",
          night: hour < 6 || hour >= 18,
          tool: "water",
          counter: {
            value: flowers,
            label: flowers === 1 ? "flower" : "flowers",
          },
          focusId,
          subjects,
          guide: {
            title: "How to grow",
            body: "Pick an empty spot to choose a flower. Water once a day or finish a task, habit, focus session or review. Three steps grow a flower. Five flowers fill a meadow.",
          },
        },
        change: { revision: growth, ids: [changed] },
        actions: [
          {
            id: "water",
            label: wateredToday
              ? "Watered"
              : plot === gardenSize
                ? "New meadow"
                : "Water",
            disabled: wateredToday,
            onClick: water,
            variant: "primary",
          },
          ...subjects.flatMap((subject) => {
            if (!subject.actionId || subject.actionId === "water") return [];
            const label = flower.parse(subject.id);
            return [
              {
                id: subject.actionId,
                label: plot % steps === 0 ? "Plant here" : "Grow next",
                onClick: () => plant(label, growth),
              },
            ];
          }),
        ],
      },
    };
  }
  const slot = createSlotState(card(), (error) =>
    host.logger?.error(String(error)),
  );
  function render() {
    slot.replaceState(card());
  }
  function publish() {
    const { flowers, wateredToday } = garden();
    activity?.publish?.({
      title: "Virtual garden",
      detail:
        flowers +
        " grown · " +
        (wateredToday ? "Watered today" : "Ready for water"),
    });
  }
  store.subscribe(() => {
    render();
    publish();
  });
  publish();
  const stops = [
    activity?.onMilestone?.(reward),
    activity?.sky?.subscribe(render),
    watchLocalTime(host, 0, () => {
      render();
      publish();
    }),
    watchLocalTime(host, 6, render),
    watchLocalTime(host, 18, render),
  ];
  const parameters = {
    type: "object",
    properties: {},
    additionalProperties: false,
  } as const;
  return {
    slots: [
      {
        id: id + ".main",
        label: "Virtual garden",
        icon: "sprout",
        priority: 35,
        state: slot,
      },
    ],
    tools: [
      validatedTool(
        "get_garden",
        "Show flowers, growth and today's watering.",
        parameters,
        z.strictObject({}),
        garden,
        { effect: "read" },
      ),
      validatedTool(
        "water_garden",
        "Water the virtual garden when asked, once per local day.",
        parameters,
        z.strictObject({}),
        async () => {
          await water();
          return garden();
        },
      ),
    ],
    dispose() {
      for (const stop of stops) stop?.();
      return store.close();
    },
  };
}
