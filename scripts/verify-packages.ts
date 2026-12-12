import { $ } from "bun";

const rootDirectory = `${import.meta.dir}/..`;
const rootPackage = (await Bun.file(
  `${rootDirectory}/package.json`,
).json()) as {
  workspaces: { catalog: { react: string } };
};
const reactVersion = rootPackage.workspaces.catalog.react.replace(/^\^/, "");

const packageDirectories = [
  "packages/ragdoll",
  "packages/ragdoll-extensions",
  ...(
    await Array.fromAsync(
      new Bun.Glob("packages/ragdoll-extension-*/package.json").scan({
        cwd: rootDirectory,
      }),
    )
  ).map((manifest) => manifest.replace(/\/package\.json$/, "")),
  ...(
    await Array.fromAsync(
      new Bun.Glob("examples/*/package.json").scan({
        cwd: rootDirectory,
      }),
    )
  ).map((manifest) => manifest.replace(/\/package\.json$/, "")),
].sort();

const temporaryRoot = Bun.env.TMPDIR ?? "/tmp";
const temporaryDirectory = `${temporaryRoot.replace(/\/$/, "")}/ragdoll-packages-${crypto.randomUUID()}`;
await $`mkdir -p ${temporaryDirectory}`.quiet();

try {
  const packedDependencies: Record<string, string> = {};

  for (const packageDirectory of packageDirectories) {
    const absoluteDirectory = `${rootDirectory}/${packageDirectory}`;
    const manifest = (await Bun.file(
      `${absoluteDirectory}/package.json`,
    ).json()) as {
      name: string;
    };
    const existingTarballs = new Set(
      await Array.fromAsync(new Bun.Glob("*.tgz").scan(temporaryDirectory)),
    );

    await $`bun pm pack --destination ${temporaryDirectory} --cwd ${absoluteDirectory}`.quiet();

    const tarballs = await Array.fromAsync(
      new Bun.Glob("*.tgz").scan(temporaryDirectory),
    );
    const tarball = tarballs.find(
      (candidate) => !existingTarballs.has(candidate),
    );
    if (!tarball) {
      throw new Error(`Packing ${manifest.name} did not produce a tarball.`);
    }

    packedDependencies[manifest.name] = `file:${temporaryDirectory}/${tarball}`;
  }

  await Bun.write(
    `${temporaryDirectory}/package.json`,
    JSON.stringify(
      {
        name: "ragdoll-package-verification",
        private: true,
        type: "module",
        dependencies: {
          ...packedDependencies,
          react: reactVersion,
          "react-dom": reactVersion,
        },
        overrides: packedDependencies,
      },
      null,
      2,
    ),
  );

  await Bun.write(
    `${temporaryDirectory}/verify.ts`,
    `
import { RagdollCharacter } from "@vokality/ragdoll";
import { builtInVariants } from "@vokality/ragdoll/variants";
import { SpyEventBus } from "@vokality/ragdoll/testing";
import { createRegistry } from "@vokality/ragdoll-extensions";
import {
  createExtensionPackageDescriptor,
  createLoader,
  parseExtensionPackageJson,
  wrapExtensionWithPackageManifest,
} from "@vokality/ragdoll-extensions/loader";
import { createSlotState, hydrateSlotState, serializeSlotState, slotActionRequestSchema, dispatchSlotAction } from "@vokality/ragdoll-extensions/slots";
import { SlotBar } from "@vokality/ragdoll-extensions/ui";
import { createExtension as createCharacter } from "@vokality/ragdoll-extension-character";
import characterManifest from "@vokality/ragdoll-extension-character/manifest" with { type: "json" };
import {createExtension as createWeatherCompanion} from "@vokality/ragdoll-extension-weather-companion";
import manifestWeatherCompanion from "@vokality/ragdoll-extension-weather-companion/manifest" with {type:"json"};
import {createExtension as createHabits} from "@vokality/ragdoll-extension-habits";
import manifestHabits from "@vokality/ragdoll-extension-habits/manifest" with {type:"json"};
import {createExtension as createGarden} from "@vokality/ragdoll-extension-garden";
import manifestGarden from "@vokality/ragdoll-extension-garden/manifest" with {type:"json"};
import {createExtension as createDailyBriefing} from "@vokality/ragdoll-extension-daily-briefing";
import manifestDailyBriefing from "@vokality/ragdoll-extension-daily-briefing/manifest" with {type:"json"};
import { createExtension as createCanvas } from "@vokality/ragdoll-extension-canvas";
import canvasManifest from "@vokality/ragdoll-extension-canvas/manifest" with { type: "json" };
import { createExtension as createTasks } from "@vokality/ragdoll-extension-tasks";
import tasksManifest from "@vokality/ragdoll-extension-tasks/manifest" with { type: "json" };
import { createExtension as createPomodoro } from "@vokality/ragdoll-extension-pomodoro";
import pomodoroManifest from "@vokality/ragdoll-extension-pomodoro/manifest" with { type: "json" };
import { createExtension as createTicTacToe } from "@vokality/ragdoll-extension-tic-tac-toe";
import ticTacToeManifest from "@vokality/ragdoll-extension-tic-tac-toe/manifest" with { type: "json" };
import { createExtension as createFlashCards } from "@vokality/ragdoll-extension-flash-cards";
import flashCardsManifest from "@vokality/ragdoll-extension-flash-cards/manifest" with { type: "json" };
import { createExtension as createNotes } from "@vokality/ragdoll-extension-notes";
import notesManifest from "@vokality/ragdoll-extension-notes/manifest" with { type: "json" };
import { createExtension as createWorkingList } from "@vokality/ragdoll-extension-working-list";
import workingListManifest from "@vokality/ragdoll-extension-working-list/manifest" with { type: "json" };
import { createExtension as createWeather } from "@example/ragdoll-extension-weather";
import weatherManifest from "@example/ragdoll-extension-weather/manifest" with { type: "json" };

const exportsToCheck = [
  RagdollCharacter,
  builtInVariants,
  SpyEventBus,
  createRegistry,
  createLoader,
  createSlotState,
  SlotBar,
];
if (exportsToCheck.some((value) => value === undefined)) {
  throw new Error("A public package entrypoint did not export its declared API.");
}

const factories = [
  [createCharacter, characterManifest],
  [createTasks, tasksManifest],
  [createWeatherCompanion,manifestWeatherCompanion],
  [createHabits,manifestHabits],
  [createGarden,manifestGarden],
  [createDailyBriefing,manifestDailyBriefing],
  [createCanvas, canvasManifest],
  [createPomodoro, pomodoroManifest],
  [createTicTacToe, ticTacToeManifest],
  [createFlashCards, flashCardsManifest],
  [createNotes, notesManifest],
  [createWorkingList, workingListManifest],
  [createWeather, weatherManifest],
] as const;
for (const [factory, packageJson] of factories) {
  const descriptor = createExtensionPackageDescriptor(
    parseExtensionPackageJson(JSON.stringify(packageJson)),
  );
  if (!descriptor) {
    throw new Error("A packed extension did not expose its package manifest.");
  }

  const runtime = factory();
  if (
    runtime.manifest.id !== descriptor.extensionId ||
    runtime.manifest.name !== descriptor.name ||
    runtime.manifest.version !== descriptor.version
  ) {
    throw new Error(
      "A packed extension runtime does not match its canonical package manifest.",
    );
  }
  const runtimeRequirements = [
    ...(runtime.manifest.requiredCapabilities ?? []),
  ].sort();
  const packageRequirements = [...descriptor.requiredCapabilities].sort();
  if (
    runtimeRequirements.length !== packageRequirements.length ||
    runtimeRequirements.some(
      (capability, index) => capability !== packageRequirements[index],
    )
  ) {
    throw new Error(
      "An extension runtime does not match its package host requirements.",
    );
  }
  const runtimeOptionalCapabilities = [
    ...(runtime.manifest.optionalCapabilities ?? []),
  ].sort();
  const packageOptionalCapabilities = [
    ...descriptor.optionalCapabilities,
  ].sort();
  if (
    runtimeOptionalCapabilities.length !== packageOptionalCapabilities.length ||
    runtimeOptionalCapabilities.some(
      (capability, index) => capability !== packageOptionalCapabilities[index],
    )
  ) {
    throw new Error(
      "An extension runtime does not match its package optional capabilities.",
    );
  }

  const extension = wrapExtensionWithPackageManifest(runtime, {
    id: descriptor.extensionId,
    name: descriptor.name,
    version: descriptor.version,
    description: descriptor.description,
    requiredCapabilities: descriptor.requiredCapabilities,
    optionalCapabilities: descriptor.optionalCapabilities,
  });
  if (typeof extension.activate !== "function") {
    throw new Error("An extension package did not create a valid extension.");
  }
}

const registry = createRegistry({
  now: Date.now,
  onListenerError: (error) => { throw error; },
});
const weather = createWeather({ defaultUnits: "fahrenheit" });
await registry.register(weather, { host: { capabilities: new Set() } });
const result = await registry.executeTool("getWeather", { location: "Paris" });
if (!result.success) {
  throw new Error(result.error ?? "Packed weather extension execution failed.");
}
await registry.executeTool("getWeather", { location: "Tokyo" });
const store = registry.getSlot("weather.main")?.slot.state;
if (!store) throw new Error("Missing packed Weather card");
const remote = hydrateSlotState(structuredClone(serializeSlotState(store.getState())),
  request => dispatchSlotAction(store.getState(),slotActionRequestSchema.parse(structuredClone(request))));
if (remote.panel.type !== "list") throw new Error("Expected a list");
await remote.panel.sections?.[1]?.actions?.[0]?.onClick();
const {panel} = store.getState();
if (panel.type !== "list" || !panel.sections?.[0]?.items[0]?.label.includes("°F") ||
    !panel.sections?.[1]?.items[0]?.label.includes("°C")) {
  throw new Error("Packed Weather card lost the section target");
}
await registry.destroy();
`,
  );

  await $`bun install`.cwd(temporaryDirectory).quiet();
  await $`bun run verify.ts`.cwd(temporaryDirectory);
  console.log(
    `Verified ${packageDirectories.length} packed packages in an isolated Bun project.`,
  );
} finally {
  await $`rm -rf ${temporaryDirectory}`.quiet();
}
