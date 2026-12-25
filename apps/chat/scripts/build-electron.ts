import { rm } from "node:fs/promises";

const electronDirectory = `${import.meta.dir}/../electron`;
const outputDirectory = `${import.meta.dir}/../dist/electron`;

await rm(outputDirectory, { recursive: true, force: true });

const builds = await Promise.all([
  Bun.build({
    entrypoints: [`${electronDirectory}/main.ts`],
    outdir: outputDirectory,
    target: "node",
    format: "esm",
    external: ["electron"],
    naming: "main.js",
  }),
  Bun.build({
    entrypoints: [`${electronDirectory}/extension-isolation/extension-page.ts`],
    outdir: outputDirectory,
    target: "browser",
    format: "esm",
    naming: "extension-page.js",
  }),
  Bun.build({
    entrypoints: [
      `${electronDirectory}/extension-isolation/extension-preload.ts`,
    ],
    outdir: outputDirectory,
    target: "node",
    format: "cjs",
    external: ["electron"],
    naming: "extension-preload.cjs",
  }),
  Bun.build({
    entrypoints: [`${electronDirectory}/preload.ts`],
    outdir: outputDirectory,
    target: "node",
    format: "cjs",
    external: ["electron"],
    naming: "preload.cjs",
  }),
]);

for (const build of builds) {
  if (!build.success) {
    for (const log of build.logs) console.error(log);
    throw new Error("Electron build failed");
  }
}
