import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow, WebFrameMain } from "electron";
import { serveAppDocuments } from "../electron/app-documents.js";
import {
  readAppDocument,
  type AppDocument,
} from "../electron/services/mcp-app.js";

/** A small MCP App, written the way a server would write one. */
const APP_HTML = `<!doctype html>
<style>body { margin: 0; font: 14px sans-serif } button { display: block; width: 100%; height: 40px }</style>
<button id="pin">Save pin</button>
<button id="site">Open site</button>
<button id="ask">Plan a route</button>
<output id="log"></output>
<script>
  const pending = new Map();
  let nextId = 1;
  window.received = [];
  window.request = (method, params = {}) => new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  });
  const notify = (method, params = {}) =>
    parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
  addEventListener("message", ({ data }) => {
    if (data.method) {
      window.received.push(data);
      if (data.method === "ui/resource-teardown") {
        localStorage.setItem("teardown", JSON.stringify(data.params ?? null));
        if (data.id !== undefined) {
          parent.postMessage({ jsonrpc: "2.0", id: data.id, result: {} }, "*");
        }
      }
    } else {
      pending.get(data.id)?.(data);
      pending.delete(data.id);
    }
  });
  const run = (id, method, params) => {
    document.getElementById(id).onclick = async () => {
      const answer = await window.request(method, params);
      document.getElementById("log").textContent = JSON.stringify(answer.result ?? answer.error);
    };
  };
  run("pin", "tools/call", { name: "save_pin", arguments: { pin: "Home" } });
  run("site", "ui/open-link", { url: "https://atlas.example/lisbon" });
  run("ask", "ui/message", { role: "user", content: { type: "text", text: "Plan a route" } });
  (async () => {
    window.host = (await window.request("ui/initialize", { protocolVersion: "2026-01-26", appCapabilities: {} })).result;
    notify("ui/notifications/initialized");
    notify("ui/notifications/size-changed", { width: 300, height: 220 });
  })();
</script>`;

const uri = "ui://atlas/map";
const appDocument: AppDocument = readAppDocument(uri, {
  contents: [{ uri, mimeType: "text/html;profile=mcp-app", text: APP_HTML }],
});

/** Real frames, origins, policies and clicks, which page scripts can't test. */
export async function verifyConversationApp(
  window: BrowserWindow,
): Promise<void> {
  const contents = window.webContents;
  const inPage = (script: string): Promise<unknown> =>
    contents.executeJavaScript(script);
  async function until(read: () => Promise<unknown>, failure: string) {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const value = await read();
      if (value) return value;
      await delay(30);
    }
    throw new Error(
      `${failure}: ${String(await inPage("document.body.innerText"))}`,
    );
  }
  async function appFrame(id: string): Promise<WebFrameMain> {
    const find = () =>
      contents.mainFrame.frames.find(
        (candidate) => candidate.origin === `lumen-app://${id}`,
      );
    await until(
      async () => find()?.executeJavaScript("window.received?.length === 2"),
      `The ${id} app did not start`,
    );
    const frame = find();
    assert(frame);
    return frame;
  }
  /** Runs as a click by the user, which grants the page user activation. */
  const click = (frame: WebFrameMain, id: string): Promise<unknown> =>
    frame.executeJavaScript(`document.getElementById("${id}").click()`, true);

  const stopServing = serveAppDocuments((id) =>
    ["map", "other", "broken"].includes(id) ? appDocument : undefined,
  );
  try {
    await until(() => inPage("Boolean(window.fixture)"), "No fixture");
    await inPage("fixture.showMap(); undefined");
    const map = await appFrame("map");
    assert.deepEqual(
      await map.executeJavaScript(
        "[host.hostInfo.name, host.hostContext.displayMode, ...received.map(({ method, params }) => method + JSON.stringify(params))]",
      ),
      [
        "Lumen",
        "inline",
        'ui/notifications/tool-input{"arguments":{"city":"Lisbon"}}',
        'ui/notifications/tool-result{"content":[{"type":"text","text":"Lisbon map"}]}',
      ],
    );
    await until(
      () => inPage(`document.querySelector("iframe").offsetHeight === 220`),
      "The frame did not take the app's height",
    );

    const attempts: unknown = await map.executeJavaScript(`(async () => {
      const refused = async (attempt) => {
        try { await attempt(); return false; } catch { return true; }
      };
      const blocked = [];
      document.addEventListener("securitypolicyviolation", (event) => blocked.push(event.effectiveDirective));
      const image = new Image();
      const imageFailed = new Promise((resolve) => { image.onerror = () => resolve(true); image.onload = () => resolve(false); });
      image.src = "https://atlas.example/pixel.png";
      return {
        page: await refused(() => parent.document.body),
        bridge: "electronAPI" in window,
        network: await refused(() => fetch("https://atlas.example/data")),
        image: await imageFailed,
        popup: window.open("https://atlas.example/") === null,
        top: await refused(() => { top.location.href = "https://atlas.example/"; }),
        camera: await refused(() => navigator.mediaDevices.getUserMedia({ video: true })),
        directives: blocked.sort().join(),
      };
    })()`);
    assert.deepEqual(attempts, {
      page: true,
      bridge: false,
      network: true,
      image: true,
      popup: true,
      top: true,
      camera: true,
      directives: "connect-src,img-src",
    });

    // Without a click, an app cannot open a site or write a message.
    await delay(50);
    assert.deepEqual(
      await map.executeJavaScript(
        `Promise.all([request("ui/open-link", { url: "https://atlas.example/" }), request("ui/message", { content: { type: "text", text: "Hi" } })]).then((answers) => answers.map(({ error }) => error?.message))`,
      ),
      ["This needs a click from the user", "This needs a click from the user"],
    );
    await click(map, "site");
    await until(
      () =>
        inPage(`fixture.log.links.join() === "https://atlas.example/lisbon"`),
      "A clicked link did not open",
    );
    await click(map, "ask");
    await until(
      () => inPage(`fixture.log.drafts.join() === "Plan a route"`),
      "A clicked message was not drafted",
    );
    await click(map, "ask");
    await until(
      () =>
        map.executeJavaScript(
          `document.getElementById("log").textContent.includes("already writing")`,
        ),
      "An app replaced the user's draft",
    );

    // A tool that changes something waits for the user.
    await click(map, "pin");
    await until(
      () => inPage(`Boolean(document.querySelector(".approval-card"))`),
      "No approval was requested",
    );
    await inPage(
      `[...document.querySelectorAll(".approval-card button")].find(({ textContent }) => textContent === "Don’t allow").click()`,
    );
    await until(
      () =>
        map.executeJavaScript(
          `document.getElementById("log").textContent.includes("did not allow")`,
        ),
      "The app was not told about the refusal",
    );
    assert.equal(
      await inPage(
        `document.activeElement === document.querySelector("iframe") && fixture.log.calls.length`,
      ),
      1,
      "Focus must return to the app and a refused tool must not run",
    );
    await click(map, "pin");
    await until(
      () => inPage(`Boolean(document.querySelector(".approval-card"))`),
      "No second approval",
    );
    await inPage(
      `[...document.querySelectorAll(".approval-card button")].find(({ textContent }) => textContent === "Allow").click()`,
    );
    await until(
      () =>
        map.executeJavaScript(
          `document.getElementById("log").textContent.includes("save_pin done")`,
        ),
      "An allowed tool did not run",
    );
    await map.executeJavaScript(
      `request("ui/update-model-context", { structuredContent: { zoom: 3 } })`,
    );
    assert.deepEqual(await inPage("fixture.log.contexts"), [
      { id: "map", context: { structuredContent: { zoom: 3 } } },
    ]);

    // Two apps have separate storage and cannot read each other.
    await inPage("fixture.showBoth(); undefined");
    const other = await appFrame("other");
    await map.executeJavaScript(
      `localStorage.setItem("token", "map"); undefined`,
    );
    assert.deepEqual(
      await other.executeJavaScript(
        `[localStorage.getItem("token"), (() => { try { return parent.frames[0].document.title; } catch { return "refused"; } })()]`,
      ),
      [null, "refused"],
    );

    // An app that cannot load says why, and recovers with the keyboard focus.
    await inPage("fixture.showBroken(); undefined");
    await until(
      () =>
        inPage(
          `document.body.innerText.includes("Trip plan can’t be shown. It couldn’t be loaded from its server.")`,
        ),
      "An unavailable app gave no reason",
    );
    await inPage(
      `fixture.states.broken = fixture.ready("broken"); document.querySelector(".app-unavailable button").focus(); document.querySelector(".app-unavailable button").click()`,
    );
    await appFrame("broken");
    assert.equal(
      await inPage(`document.activeElement?.tagName`),
      "IFRAME",
      "Focus was lost after trying again",
    );
    for (const width of [800, 350]) {
      window.setContentSize(width, 700);
      await until(
        () =>
          inPage(
            `innerWidth === ${width} && document.querySelector(".conversation-app").getBoundingClientRect().right <= innerWidth`,
          ),
        `An app overflows at ${width}`,
      );
    }

    // Disconnecting a ready app unmounts its iframe cleanly.
    await inPage(`
      fixture.states.broken = {
        status: "unavailable",
        reason: "Atlas isn’t connected.",
        canRetry: false,
      };
      fixture.connectionsChanged();
      undefined
    `);
    await until(
      () =>
        inPage(
          `!document.querySelector("iframe") && document.body.innerText.includes("Atlas isn’t connected.")`,
        ),
      "Disconnecting a ready app left its iframe mounted",
    );

    // Remounting the app and unmounting delivers ui/resource-teardown before detachment.
    await inPage(`
      fixture.states.broken = fixture.ready("broken");
      fixture.connectionsChanged();
      undefined
    `);
    const remounted = await appFrame("broken");
    const priorTeardown: unknown = await remounted.executeJavaScript(
      `localStorage.getItem("teardown")`,
    );
    assert.equal(
      priorTeardown,
      JSON.stringify({ reason: "The conversation no longer shows this app" }),
      "Unmounting a mounted MCP App must deliver ui/resource-teardown before detachment",
    );
    await inPage("fixture.clear(); undefined");
  } finally {
    stopServing();
  }
}
