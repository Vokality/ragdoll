import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer as createSocketServer } from "node:net";
import { join } from "node:path";
import { app, webContents } from "electron";
import { ExtensionSandbox } from "../electron/extension-isolation/extension-sandbox.js";
import { createExtensionPackageFileSystem } from "../electron/infrastructure/extension-package-file-system.js";
import { ExtensionStorage } from "../electron/infrastructure/extension-storage.js";
import type { MainProcessConfig } from "../electron/main-process-config.js";
import { createTestExtensionManager } from "../electron/test-support/test-extension-manager.js";
import {
  writeTestPackage,
  type TestPackage,
} from "../electron/test-support/test-extension-package.js";

type ExtensionPaths = Pick<
  MainProcessConfig,
  "extensionPagePath" | "extensionPreloadPath"
>;

/** Extensions in the real sandbox, which exists only in Electron. */
export async function verifyExtensionIsolation(
  paths: ExtensionPaths,
): Promise<void> {
  await verifyFailuresStayApart(paths);
  await verifySandbox(paths);
  await verifyRequestsStayCheap(paths);
}

async function withExtensions(
  { extensionPagePath, extensionPreloadPath }: ExtensionPaths,
  packages: TestPackage[],
  run: (
    manager: ReturnType<typeof createTestExtensionManager>,
    root: string,
    log: string[],
  ) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(app.getPath("userData"), "isolation-test-"));
  const log: string[] = [];
  const record = (...values: unknown[]) => {
    log.push(values.map(String).join(" "));
  };
  await Promise.all(packages.map((options) => writeTestPackage(root, options)));
  const sandbox = new ExtensionSandbox({
    pagePath: extensionPagePath,
    preloadPath: extensionPreloadPath,
    reportError: record,
  });
  const manager = createTestExtensionManager({
    packageRoots: [{ path: root, layout: "installed" }],
    fileSystem: createExtensionPackageFileSystem(),
    storage: new ExtensionStorage(root),
    startProcess: sandbox.start,
    logger: { debug() {}, info() {}, warn: record, error: record },
    // Long enough that running out of memory is noticed before the silence.
    isolationTiming: { busyCheckMs: 500, checkMs: 2_000 },
  });
  try {
    await run(manager, root, log);
  } finally {
    await manager.destroy();
    sandbox.destroy();
    await rm(root, { recursive: true, force: true });
  }
}

const HEALTHY: TestPackage = {
  id: "healthy",
  activate: `return { tools: [tool("healthy", () => ({ success: true }))] };`,
};

async function verifyFailuresStayApart(paths: ExtensionPaths): Promise<void> {
  const broken: TestPackage = {
    id: "broken",
    activate: `return { tools: [
      tool("loop", () => { for (;;); }),
      tool("fill_memory", () => { const kept = []; for (;;) kept.push(new Array(100_000).fill(Math.random())); }),
    ] };`,
  };
  // Apart from the others, because a fourth failure keeps an extension off.
  const leaking: TestPackage = {
    id: "leaking",
    activate: `return { tools: [
      tool("fill_buffers", () => { const kept = []; for (;;) kept.push(new Uint8Array(1_000_000).fill(1)); }),
      tool("fill_console", () => { for (let i = 0; i < 200_000; i += 1) console.dir(i); return { success: true }; }),
    ] };`,
  };
  await withExtensions(paths, [HEALTHY, broken, leaking], async (manager) => {
    let previous = performance.now();
    let longestPause = 0;
    const watch = setInterval(() => {
      const now = performance.now();
      longestPause = Math.max(longestPause, now - previous);
      previous = now;
    }, 5);
    try {
      await manager.initialize();
      longestPause = 0;
      for (const [name, reason] of [
        ["loop", /stopped responding/],
        // Its own heap ends it, long before the limit for the whole process.
        ["fill_memory", /ran out of memory|stopped unexpectedly/],
        ["fill_buffers", /too much memory/],
      ] as const) {
        const failing = manager.executeTool(name, {});
        assert.equal((await manager.executeTool("healthy", {})).success, true);
        const { success, error } = await failing;
        assert.equal(success, false, `${name} did not fail`);
        assert.match(error ?? "", reason);
        const deadline = performance.now() + 5_000;
        while (!manager.hasTool(name)) {
          assert(performance.now() < deadline, `${name} did not recover`);
          // eslint-disable-next-line react-doctor/async-await-in-loop -- Wait for the restart before breaking it again.
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      }
      assert.deepEqual(await manager.executeTool("fill_console", {}), {
        success: true,
      });
      assert(
        longestPause < 250,
        `The app paused for ${Math.round(longestPause)} ms`,
      );
      console.log(
        `PASS: an extension that loops or fills its memory or buffers restarts alone, and one that fills the console keeps running; the app never paused longer than ${Math.round(longestPause)} ms`,
      );
    } finally {
      clearInterval(watch);
    }
  });
}

/** What an extension could try, and what it should get. */
const ATTEMPTS: Record<string, { code: string; expected: unknown }> = {
  "has no Node.js": {
    code: `[typeof process, typeof require, typeof Buffer]`,
    expected: ["undefined", "undefined", "undefined"],
  },
  "cannot import a Node.js module": {
    code: `await import("node:fs").then(() => "loaded", () => "refused")`,
    expected: "refused",
  },
  "cannot read a file": {
    code: `await fetch("file:///etc/hosts").then(() => "read", () => "refused")`,
    expected: "refused",
  },
  "cannot leave its package": {
    code: `await Promise.all(["/package/%2e%2e%2foutside.js", "/package/link.js", "/runtime.js"].map((path) => fetch(new URL(path, import.meta.url)).then(({ status }) => status, () => "refused")))`,
    expected: [404, 404, 200],
  },
  "can import its own files": {
    code: `(await import("./part.js")).answer`,
    expected: 42,
  },
  "cannot keep data outside Lumen": {
    code: `[typeof localStorage, typeof indexedDB, typeof caches, typeof document.cookie]`,
    expected: ["undefined", "undefined", "undefined", "undefined"],
  },
  "cannot reach this computer": {
    code: `await Promise.all([
      ...["http:", "https:"].map((protocol) => fetch(LOCAL_URL.replace("http:", protocol)).then(() => "reached", () => "refused")),
      fetch(LOCAL_URL.replace("http:", "https:").replace("127.0.0.1", "localhost")).then(() => "reached", () => "refused"),
      new Promise((resolve) => { const socket = new WebSocket(LOCAL_URL.replace("http:", "wss:")); socket.onopen = () => resolve("reached"); socket.onclose = () => resolve("refused"); }),
    ])`,
    expected: ["refused", "refused", "refused", "refused"],
  },
  "cannot open another page": {
    code: `(location.href = "https://example.com", await new Promise((resolve) => setTimeout(resolve, 100)), typeof open)`,
    expected: "undefined",
  },
  "gets no page, graphics, calls, workers or devices": {
    code: `[Object.getPrototypeOf(document), ...["createElement", "defaultView", "body"].map((name) => typeof document[name]), ...["Node", "Document", "OffscreenCanvas", "RTCPeerConnection", "WebTransport", "Worker", "BroadcastChannel", "speechSynthesis", "history", "Notification"].map((name) => typeof globalThis[name]), ...["gpu", "geolocation", "permissions", "clipboard"].map((name) => typeof navigator[name])].filter((found) => found !== null && found !== "undefined")`,
    expected: [],
  },
  "finds only the features Lumen lists": {
    code: `(() => { const found = new Set(); for (let level = globalThis; level && level !== EventTarget.prototype; level = Object.getPrototypeOf(level)) for (const name of Object.getOwnPropertyNames(level)) found.add(name); return ["document", "location", "top", "window", "fetch", "WebSocket", "setTimeout"].every((name) => found.has(name)) && found.size < 160; })()`,
    expected: true,
  },
  "keeps the web features it needs": {
    code: `[crypto.randomUUID().length, structuredClone({ a: 1 }), new Function("return 1")(), new TextDecoder().decode(new TextEncoder().encode("ü")), new URL("?a=1", "https://example.com").searchParams.get("a"), await new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("x")); controller.close(); } })).text(), new AbortController().signal.aborted, (await crypto.subtle.digest("SHA-256", new Uint8Array(1))).byteLength, new Intl.NumberFormat("en").format(1000), typeof navigator.onLine, navigator.language.length > 0, WebSocket.OPEN, await (async () => { const form = new FormData(); form.set("photo", new File(["x"], "photo.png")); const sent = await new Response(form).formData(); return [sent.get("photo").name, (await new Response(new Blob(["ab"])).blob()).size]; })()]`,
    expected: [
      36,
      { a: 1 },
      1,
      "ü",
      "1",
      "x",
      false,
      32,
      "1,000",
      "boolean",
      true,
      1,
      ["photo.png", 2],
    ],
  },
  "has timers that run on time": {
    code: `await (async () => { const start = performance.now(); for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 10)); return performance.now() - start < 1_000; })()`,
    expected: true,
  },
};

async function verifySandbox(paths: ExtensionPaths): Promise<void> {
  let reached = 0;
  // Counts connections. A refused certificate would hide a request that got here.
  const server = createSocketServer((socket) => {
    reached += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  assert(address && typeof address === "object");
  const names = Object.keys(ATTEMPTS);
  const probe: TestPackage = {
    id: "probe",
    activate: `const LOCAL_URL = "http://127.0.0.1:${address.port}/";
      return { tools: [
        ${names.map((name, index) => `tool("attempt_${index}", async () => ({ success: true, data: ${ATTEMPTS[name]?.code} }))`).join(",\n")},
        tool("throw_later", () => { setTimeout(() => { throw new Error("thrown later"); }); Promise.reject(new Error("rejected later")); return { success: true }; }),
      ] };`,
  };
  try {
    await withExtensions(
      paths,
      [HEALTHY, probe],
      async (manager, root, log) => {
        await writeFile(join(root, "outside.js"), "export default 'outside';");
        await writeFile(
          join(root, "probe/part.js"),
          "export const answer = 42;",
        );
        await symlink(join(root, "outside.js"), join(root, "probe/link.js"));
        await manager.initialize();
        const pages = webContents
          .getAllWebContents()
          .filter((contents) =>
            contents.getURL().startsWith("lumen-extension:"),
          );
        const processes = new Set(pages.map((page) => page.getOSProcessId()));
        assert.equal(processes.size, 2, "Each extension needs its own process");
        const sessions = new Set(pages.map((page) => page.session));
        assert.equal(sessions.size, 2, "Each extension needs its own session");
        for (const metric of app.getAppMetrics())
          if (processes.has(metric.pid) && process.platform !== "linux")
            assert.equal(
              metric.sandboxed,
              true,
              "The process is not sandboxed",
            );
        for (const [index, name] of names.entries()) {
          // eslint-disable-next-line react-doctor/async-await-in-loop -- One attempt must not disturb the next.
          const result = await manager.executeTool(`attempt_${index}`, {});
          assert.deepEqual(
            result,
            { success: true, data: ATTEMPTS[name]?.expected },
            `An extension ${name}`,
          );
        }
        assert.equal(reached, 0, "An extension reached a local server");

        // A mistake outside any call is logged, and the extension keeps working.
        await manager.executeTool("throw_later", {});
        const deadline = performance.now() + 5_000;
        while (
          !["thrown", "rejected"].every((word) =>
            log.join().includes(`${word} later`),
          )
        ) {
          assert(
            performance.now() < deadline,
            `Errors were lost: ${log.join()}`,
          );
          // eslint-disable-next-line react-doctor/async-await-in-loop -- Poll until both arrive.
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.equal(
          (await manager.executeTool("attempt_0", {})).success,
          true,
        );
      },
    );
  } finally {
    server.close();
  }
  console.log(`PASS: an isolated extension ${names.join(", ")}`);
  if (process.platform === "linux")
    console.log(
      "NOT CHECKED: whether Linux sandboxes the process, because this suite starts Electron with --no-sandbox",
    );
}

async function verifyRequestsStayCheap(paths: ExtensionPaths): Promise<void> {
  const FILE_MB = 40;
  const demanding: TestPackage = {
    id: "demanding",
    activate: `const request = (name) => fetch(new URL(name, import.meta.url)).then((response) => response.ok, () => false);
      return { tools: [
        tool("read_large_files", async () => ({ success: true, data: (await Promise.all(Array.from({ length: 20 }, () => request("./large.bin")))).every(Boolean) })),
        tool("read_many_files", async () => ({ success: true, data: (await Promise.all(Array.from({ length: 300 }, () => request("./package.json")))).every(Boolean) })),
      ] };`,
  };
  await withExtensions(paths, [HEALTHY, demanding], async (manager, root) => {
    await writeFile(
      join(root, "demanding/large.bin"),
      Buffer.alloc(FILE_MB * 1024 * 1024),
    );
    await manager.initialize();
    const megabytes = () => process.memoryUsage().rss / 1024 / 1024;
    const before = megabytes();
    let most = before;
    let previous = performance.now();
    let longestPause = 0;
    const watch = setInterval(() => {
      const now = performance.now();
      longestPause = Math.max(longestPause, now - previous);
      previous = now;
      most = Math.max(most, megabytes());
    }, 5);
    try {
      assert.deepEqual(await manager.executeTool("read_large_files", {}), {
        success: true,
        data: true,
      });
      // Kept whole, the files would take twenty times their size.
      const grown = Math.round(most - before);
      assert(grown < FILE_MB * 12, `Reading files took ${grown} MB`);
      assert.deepEqual(await manager.executeTool("read_many_files", {}), {
        success: true,
        data: true,
      });
      assert(
        longestPause < 250,
        `The app paused for ${Math.round(longestPause)} ms`,
      );
      console.log(
        `PASS: an extension that reads large files and many files at once took ${grown} MB and paused the app for at most ${Math.round(longestPause)} ms`,
      );
    } finally {
      clearInterval(watch);
    }
  });
}
