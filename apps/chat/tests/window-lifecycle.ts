import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app } from "electron";
import { createMainProcessConfig } from "../electron/main-process-config.js";
import { WindowService } from "../electron/services/window-service.js";
import { RendererEventService } from "../electron/services/renderer-event-service.js";
import { ExternalNavigationService } from "../electron/services/external-navigation-service.js";
import { serveWindowPage } from "../electron/window-page.js";

export async function verifyWindowLoadRecovery(): Promise<void> {
  const directory = await mkdtemp(
    join(app.getPath("userData"), "window-test-"),
  );
  const config = createMainProcessConfig(app, directory);
  config.isDevelopment = false;
  const pagePath = join(directory, "index.html");
  config.preloadPath = join(directory, "preload.cjs");
  await writeFile(config.preloadPath, "");
  const stopServing = serveWindowPage(directory);
  const events = new RendererEventService();
  const asked: string[] = [];
  let answers = true;
  const service = new WindowService(
    config,
    new ExternalNavigationService(async () => {}),
    events,
    () => {},
    (_window, problem, recovered) => {
      asked.push(problem);
      if (answers) return Promise.resolve(true);
      return new Promise((resolve) => {
        recovered.addEventListener("abort", () => {
          asked.push("closed");
          // Too late: the window already works again.
          resolve(true);
        });
      });
    },
  );
  try {
    const first = service.create();
    const second = service.create();
    await Promise.all([
      assert.rejects(first, /ERR_/),
      assert.rejects(second, /ERR_/),
    ]);
    assert.equal(
      first,
      second,
      "Concurrent callers did not share window loading",
    );
    assert.equal(
      service.hasWindow(),
      false,
      "Failed load retained a blank window",
    );
    events.slotsChanged();
    await writeFile(
      pagePath,
      '<!doctype html><title>Recovered window</title><iframe srcdoc="App" allow="clipboard-read *; midi *"></iframe>',
    );
    const recovered = await service.create();
    try {
      assert.equal(service.hasWindow(), true);
      assert.equal(recovered.webContents.getTitle(), "Recovered window");
      assert.equal(
        await service.create(),
        recovered,
        "Live window was duplicated",
      );
      const readPermission = `navigator.permissions.query({ name: "clipboard-read" }).then(({ state }) => state)`;
      const [app] = recovered.webContents.mainFrame.frames;
      assert(app);
      assert.deepEqual(
        [
          await recovered.webContents.executeJavaScript(readPermission),
          await app.executeJavaScript(readPermission),
          await app.executeJavaScript(
            `navigator.requestMIDIAccess().then(() => "allowed", ({ name }) => name)`,
          ),
        ],
        ["granted", "denied", "NotAllowedError"],
        "A frame received device access",
      );
      const loaded = () =>
        new Promise<void>((resolve) => {
          recovered.webContents.once("did-finish-load", () => resolve());
        });
      const reloaded = loaded();
      recovered.webContents.forcefullyCrashRenderer();
      await reloaded;
      assert.equal(recovered.webContents.getTitle(), "Recovered window");
      // The button on the screen for a window that cannot be shown.
      const afterButton = loaded();
      void recovered.webContents.executeJavaScript("location.reload()");
      await afterButton;
      assert.equal(recovered.webContents.getTitle(), "Recovered window");
      const afterHang = loaded();
      recovered.emit("unresponsive");
      await afterHang;
      assert.deepEqual(asked, ["unresponsive"]);
      assert.equal(recovered.webContents.getTitle(), "Recovered window");

      // The question goes away with the problem, and nothing reloads.
      answers = false;
      const pid = recovered.webContents.getOSProcessId();
      recovered.emit("unresponsive");
      recovered.emit("responsive");
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepEqual(asked, ["unresponsive", "unresponsive", "closed"]);
      assert.equal(recovered.webContents.getOSProcessId(), pid);

      // A page that crashes meanwhile loads again without an answer.
      const afterCrash = loaded();
      recovered.emit("unresponsive");
      recovered.webContents.forcefullyCrashRenderer();
      await afterCrash;
      assert.deepEqual(asked.slice(3), ["unresponsive", "closed"]);
      assert.equal(recovered.webContents.getTitle(), "Recovered window");
    } finally {
      recovered.destroy();
    }
    assert.equal(service.hasWindow(), false);
    console.log(
      "PASS: failed window load releases ownership, a window that crashes, hangs or reloads itself loads again, and the question about it closes when it recovers",
    );
  } finally {
    stopServing();
    await rm(directory, { recursive: true, force: true });
  }
}
