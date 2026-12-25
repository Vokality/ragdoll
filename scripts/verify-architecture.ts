import { isBuiltin } from "node:module";
import { dirname, relative, resolve, sep } from "node:path";

/** Checks this repository, or the workspace passed as an argument. */
const workspaceRoot = resolve(Bun.argv[2] ?? resolve(import.meta.dir, ".."));
const sourceGlob = new Bun.Glob("{apps,packages,examples}/**/*.{ts,tsx}");
const importPattern =
  /(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
const violations: string[] = [];

function sourcePath(file: string): string {
  return file.split(sep).join("/");
}

function resolvedImport(file: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  return sourcePath(relative(workspaceRoot, resolve(dirname(file), specifier)));
}

function report(file: string, specifier: string, rule: string): void {
  violations.push(
    `${sourcePath(relative(workspaceRoot, file))}: ${rule} (${specifier})`,
  );
}

async function readPackageJson(directory: string): Promise<{
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}> {
  return Bun.file(resolve(workspaceRoot, directory, "package.json")).json();
}

function dependencyNames(pkg: {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}): string[] {
  return [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ];
}

const ragdollPackage = await readPackageJson("packages/ragdoll");
for (const name of dependencyNames(ragdollPackage)) {
  if (
    name.startsWith("@vokality/ragdoll-extension") ||
    name === "electron" ||
    name.startsWith("apps/")
  ) {
    violations.push(
      `packages/ragdoll/package.json: character core cannot depend on apps or extensions (${name})`,
    );
  }
}

const extensionsPackage = await readPackageJson("packages/ragdoll-extensions");
for (const name of dependencyNames(extensionsPackage)) {
  if (
    name.startsWith("@vokality/ragdoll-extension-") ||
    name === "@vokality/ragdoll" ||
    name === "electron" ||
    name.startsWith("apps/")
  ) {
    violations.push(
      `packages/ragdoll-extensions/package.json: extension framework cannot depend on the character framework, apps, or first-party extensions (${name})`,
    );
  }
}

const extensionPackageDirs = (
  await Array.fromAsync(
    new Bun.Glob("packages/ragdoll-extension-*/package.json").scan({
      cwd: workspaceRoot,
    }),
  )
).map((manifest) => dirname(manifest));
for (const directory of extensionPackageDirs) {
  const pkg = await readPackageJson(directory);
  for (const name of dependencyNames(pkg)) {
    if (
      (name.startsWith("@vokality/ragdoll-extension-") && name !== pkg.name) ||
      name === "electron" ||
      name === "@vokality/ragdoll"
    ) {
      violations.push(
        `${directory}/package.json: extension packages cannot depend on the character framework, apps, or other extensions (${name})`,
      );
    }
  }
}

const examplePackageDirs = (
  await Array.fromAsync(
    new Bun.Glob("examples/*/package.json").scan({
      cwd: workspaceRoot,
    }),
  )
).map((manifest) => dirname(manifest));
for (const directory of examplePackageDirs) {
  const pkg = await readPackageJson(directory);
  for (const name of dependencyNames(pkg)) {
    if (
      name.startsWith("@vokality/ragdoll-extension-") ||
      name === "electron" ||
      name === "@vokality/ragdoll" ||
      name.startsWith("apps/")
    ) {
      violations.push(
        `${directory}/package.json: example extensions cannot depend on the character framework, apps, Electron, or other extensions (${name})`,
      );
    }
  }
}

const ipcContract = "apps/chat/shared/ipc.ts";
const extensionPageModules = new Set([
  "apps/chat/electron/extension-isolation/describe-value.ts",
  "apps/chat/electron/extension-isolation/extension-page.ts",
  "apps/chat/electron/extension-isolation/extension-runtime.ts",
  "apps/chat/electron/extension-isolation/page-features.ts",
  "apps/chat/electron/extension-isolation/protocol.ts",
  "apps/chat/electron/extension-isolation/rpc.ts",
  "apps/chat/electron/extension-isolation/runtime-host.ts",
  "apps/chat/electron/extension-isolation/update-publisher.ts",
]);
const ipcChannelLiteral =
  /["']((?:auth|cards|character|chat|connections|experience|extensions|settings|shell):[a-z0-9-]+)["']/g;

function checkChatImport(
  file: string,
  source: string,
  specifier: string,
  target: string | null,
): void {
  const renderer = source.startsWith("apps/chat/src/");
  const shared = source.startsWith("apps/chat/shared/");
  const main = source.startsWith("apps/chat/electron/");
  const hostDependency =
    isBuiltin(specifier) ||
    specifier === "electron" ||
    specifier === "@vokality/ragdoll-extensions/loader" ||
    specifier.startsWith("@modelcontextprotocol/") ||
    specifier === "openai" ||
    specifier.startsWith("openai/");

  if (
    (renderer || shared) &&
    (hostDependency || target?.startsWith("apps/chat/electron/"))
  ) {
    report(
      file,
      specifier,
      "renderer and shared contracts cannot depend on the Electron host or provider adapters",
    );
  }
  if (
    (main || shared) &&
    (target?.startsWith("apps/chat/src/") ||
      specifier.startsWith("@/") ||
      /^(react|react-dom)(\/|$)/.test(specifier))
  ) {
    report(
      file,
      specifier,
      "main and shared contracts cannot depend on the React renderer",
    );
  }
  if (
    (source === "apps/chat/electron/preload.ts" ||
      source ===
        "apps/chat/electron/extension-isolation/extension-preload.ts") &&
    specifier !== "electron" &&
    target !== "apps/chat/shared/ipc.js"
  ) {
    report(
      file,
      specifier,
      "preload imports only Electron and the IPC contract",
    );
  }
  if (
    extensionPageModules.has(source) &&
    (isBuiltin(specifier) ||
      specifier === "electron" ||
      specifier.startsWith("@modelcontextprotocol/") ||
      specifier === "openai" ||
      specifier.startsWith("openai/") ||
      target?.startsWith("apps/chat/electron/domain/") ||
      target?.startsWith("apps/chat/electron/infrastructure/"))
  ) {
    report(
      file,
      specifier,
      "sandboxed extension runtime cannot depend on Electron, Node built-ins, chat domain, or host infrastructure",
    );
  }
  if (
    source.startsWith("apps/chat/electron/domain/") &&
    (hostDependency ||
      (target?.startsWith("apps/chat/electron/") &&
        !target.startsWith("apps/chat/electron/domain/")))
  ) {
    report(
      file,
      specifier,
      "chat domain cannot depend on host services or adapters",
    );
  }
}

for await (const relativeFile of sourceGlob.scan({ cwd: workspaceRoot })) {
  if (
    relativeFile.includes("/dist/") ||
    relativeFile.includes("/node_modules/") ||
    relativeFile.endsWith(".test.ts") ||
    relativeFile.endsWith(".test.tsx")
  ) {
    continue;
  }

  const file = resolve(workspaceRoot, relativeFile);
  const normalizedFile = sourcePath(relativeFile);
  const extensionPackage = normalizedFile.match(
    /^(packages\/ragdoll-extension-[^/]+)/,
  )?.[1];
  const contents = await Bun.file(file).text();
  if (
    normalizedFile.startsWith("apps/chat/src/") &&
    normalizedFile.endsWith(".tsx")
  ) {
    const sharedControl = normalizedFile.startsWith(
      "apps/chat/src/components/ui/",
    );
    for (const match of contents.matchAll(
      /<(button|input|textarea|select|datalist)(?=[\s/>])/g,
    )) {
      const element = match[1];
      if (!element) continue;
      if (element === "select" || element === "datalist") {
        report(file, element, "Use the shared Select for cross-platform menus");
      } else if (!sharedControl) {
        report(file, element, "Use a shared control from components/ui");
      }
    }
  }
  for (const match of contents.matchAll(importPattern)) {
    const specifier = match[1] ?? match[2];
    if (!specifier) continue;
    const target = resolvedImport(file, specifier);

    if (
      normalizedFile.startsWith("packages/ragdoll/src/") &&
      (specifier.startsWith("@vokality/ragdoll-extension") ||
        specifier === "electron" ||
        target?.startsWith("apps/") ||
        target?.startsWith("packages/ragdoll-extension"))
    ) {
      report(
        file,
        specifier,
        "character core cannot depend on apps or extensions",
      );
    }

    if (
      normalizedFile.startsWith("packages/ragdoll/src/variants/") &&
      /^(react|react-dom)(\/|$)/.test(specifier)
    ) {
      report(
        file,
        specifier,
        "character variants entrypoint must remain React-free",
      );
    }

    if (
      normalizedFile.startsWith("packages/ragdoll-extensions/src/") &&
      (specifier.startsWith("@vokality/ragdoll-extension-") ||
        specifier === "@vokality/ragdoll" ||
        specifier.startsWith("@vokality/ragdoll/") ||
        specifier === "electron" ||
        target?.startsWith("apps/") ||
        target === "packages/ragdoll" ||
        target?.startsWith("packages/ragdoll/") ||
        target?.startsWith("packages/ragdoll-extension-"))
    ) {
      report(
        file,
        specifier,
        "the extension framework cannot depend on the character framework, apps, or first-party extensions",
      );
    }

    if (
      normalizedFile.startsWith("examples/") &&
      (specifier.startsWith("@vokality/ragdoll-extension-") ||
        specifier === "electron" ||
        specifier === "@vokality/ragdoll" ||
        specifier.startsWith("@vokality/ragdoll/") ||
        target?.startsWith("apps/") ||
        target === "packages/ragdoll" ||
        target?.startsWith("packages/ragdoll/") ||
        target?.startsWith("packages/ragdoll-extension-"))
    ) {
      report(
        file,
        specifier,
        "example extensions cannot depend on the character framework, apps, Electron, or other extensions",
      );
    }

    if (
      extensionPackage &&
      (specifier.startsWith("@vokality/ragdoll-extension-") ||
        specifier === "electron" ||
        specifier === "@vokality/ragdoll" ||
        specifier.startsWith("@vokality/ragdoll/") ||
        target?.startsWith("apps/") ||
        target === "packages/ragdoll" ||
        target?.startsWith("packages/ragdoll/") ||
        (/^packages\/ragdoll-extension-[^/]+\//.test(target ?? "") &&
          !target?.startsWith(`${extensionPackage}/`)))
    ) {
      report(
        file,
        specifier,
        "extension packages cannot depend on the character framework, apps, Electron, or other extensions",
      );
    }

    if (
      normalizedFile.startsWith("packages/ragdoll-extensions/src/") &&
      !normalizedFile.startsWith("packages/ragdoll-extensions/src/ui/") &&
      (/^(react|react-dom)(\/|$)/.test(specifier) ||
        specifier === "@phosphor-icons/react" ||
        specifier.startsWith("@phosphor-icons/react/") ||
        target?.startsWith("packages/ragdoll-extensions/src/ui/"))
    ) {
      report(
        file,
        specifier,
        "the default extension framework must remain React-free",
      );
    }

    if (normalizedFile.startsWith("apps/chat/")) {
      checkChatImport(file, normalizedFile, specifier, target);
      if (
        normalizedFile === ipcContract &&
        !match[0].startsWith("import type ")
      ) {
        report(
          file,
          specifier,
          "the preload contract must use type-only imports",
        );
      }
    }

    if (
      !normalizedFile.includes("/testing/") &&
      (specifier === "@vokality/ragdoll/testing" ||
        target?.includes("/testing/"))
    ) {
      report(
        file,
        specifier,
        "production source cannot import testing helpers",
      );
    }
  }

  if (
    normalizedFile.startsWith("apps/chat/") &&
    normalizedFile !== ipcContract
  ) {
    for (const match of contents.matchAll(ipcChannelLiteral)) {
      const channel = match[1];
      if (channel) {
        report(
          file,
          channel,
          "Electron IPC channel names must be declared in IPC_CHANNELS",
        );
      }
    }
  }
}

if (violations.length > 0) {
  console.error(violations.join("\n"));
  process.exit(1);
}

console.log("Architecture boundaries verified");
