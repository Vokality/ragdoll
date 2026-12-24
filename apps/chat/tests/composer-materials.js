import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { DraftMaterialService } from "../src/application/draft-material-service.ts";
import { ChatInput } from "../src/components/chat-input.tsx";
import { MessageMaterials } from "../src/components/message-materials.tsx";
import { prepareAttachment } from "../src/infrastructure/prepare-attachment.ts";
import "../src/styles/global.css";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = createRoot(document.getElementById("root"));
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const query = (selector) => document.querySelector(selector);
const settle = (ms = 0) =>
  act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const until = async (condition, message) => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return;
    await settle(20);
  }
  throw new Error(message);
};

const uploads = new Map();
const discarded = [];
const items = ["Groceries", "Garden plan", "Weekly review"].map((title) => ({
  extensionId: "app",
  providerId: "notes",
  itemId: title,
  title,
  detail: "Today",
  label: "Notes",
  icon: "bookmark",
}));
const materials = new DraftMaterialService(
  {
    addAttachment: async ({ data, ...details }) => {
      const id = crypto.randomUUID();
      uploads.set(id, { data, ...details });
      return { id, ...details };
    },
    discardAttachment: async (id) => void discarded.push(id),
    getAttachmentPreview: async (id) => {
      const { mediaType, data } = uploads.get(id);
      return mediaType === "text/plain"
        ? null
        : `data:${mediaType};base64,${btoa(String.fromCharCode(...data))}`;
    },
    searchReferences: async (text) =>
      items.filter(({ title }) =>
        title.toLowerCase().includes(text.toLowerCase()),
      ),
  },
  prepareAttachment,
  (error) => {
    throw error;
  },
);
const sent = [];
let accept = true;
let saving = Promise.resolve();

async function type(value) {
  const input = query("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ).set.call(input, value);
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function press(key) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => query("textarea").dispatchEvent(event));
  return event;
}
async function drop(...files) {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  await act(async () =>
    query("form").dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
    ),
  );
}
async function picture(width, height, name) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "teal";
  context.fillRect(0, 0, width, height);
  return new File([await canvas.convertToBlob()], name, { type: "image/png" });
}
const options = () => [...document.querySelectorAll('[role="option"]')];
const chips = () => [...document.querySelectorAll(".draft-materials > li")];

try {
  await act(async () =>
    root.render(
      React.createElement(ChatInput, {
        materials,
        onSend: async (draft) => {
          sent.push(draft);
          await saving;
          return accept;
        },
        onStop() {},
        isBusy: false,
        placeholder: "Message",
      }),
    ),
  );
  const input = query("textarea");
  const send = query('[aria-label="Send message"]');

  await type("Read @");
  await until(() => options().length === 3, "@ must list items");
  check(
    query('[role="listbox"]').id === input.getAttribute("aria-controls") &&
      options()[0].id === input.getAttribute("aria-activedescendant"),
    "The message field must name the open list and its active item",
  );
  await press("ArrowDown");
  check(
    options()[1].getAttribute("aria-selected") === "true" &&
      input.getAttribute("aria-activedescendant") === options()[1].id,
    "Arrow keys must move through the items",
  );
  await press("ArrowUp");
  await press("ArrowUp");
  check(
    options()[2].getAttribute("aria-selected") === "true",
    "Moving up from the first item must reach the last",
  );
  await type("Read");
  await type("Read @");
  await until(() => options().length === 3, "A new @ must list items again");
  check(
    options()[0].getAttribute("aria-selected") === "true",
    "A new @ must start from the first item",
  );
  await type("Read @gard");
  await until(() => options().length === 1, "Typing must filter the items");
  const picked = await press("Enter");
  check(
    picked.defaultPrevented && sent.length === 0,
    "Enter must pick the item instead of sending",
  );
  check(
    input.value === "Read Garden plan " &&
      input.selectionStart === input.value.length &&
      chips().length === 1 &&
      !query(".mention-popover"),
    "Picking an item must complete its name and add it to the message",
  );

  await type("Read Garden plan and @gro");
  await until(() => options().length === 1, "A second mention must search");
  await press("Escape");
  check(!query(".mention-popover"), "Escape must close the list");
  await press("Enter");
  await settle();
  check(
    sent.length === 1 &&
      sent[0].content === "Read Garden plan and @gro" &&
      JSON.stringify(sent[0].references) ===
        JSON.stringify([
          { extensionId: "app", providerId: "notes", itemId: "Garden plan" },
        ]) &&
      chips().length === 0,
    "Enter must send once the list is closed, with the items as targets",
  );

  // Stopped before it was sent, after the user started the next one.
  accept = false;
  const stopped = Promise.withResolvers();
  saving = stopped.promise;
  await type("Read @gard");
  await until(() => options().length === 1, "A mention must search");
  await press("Enter");
  await press("Enter");
  check(input.value === "", "Sending must empty the message field");
  await type("And @groc");
  await until(() => options().length === 1, "The next message must search");
  await press("Enter");
  await act(async () => stopped.resolve());
  await until(
    () =>
      input.value === "Read Garden plan \n\nAnd Groceries " &&
      chips().length === 2,
    "A message that was not sent must come back in front of the next one",
  );
  for (const chip of chips())
    await act(async () => chip.querySelector("button").click());
  accept = true;
  saving = Promise.resolve();

  await type("@zzz");
  await until(
    () => query(".mention-popover")?.textContent.includes("No items match"),
    "A search with no match must say so",
  );
  await type("");

  check(send.disabled, "An empty message cannot be sent");
  await drop(
    await picture(3000, 1500, "wide.png"),
    new File(["Ship Friday"], "plan.md"),
  );
  await until(
    () => chips().length === 2 && query(".draft-materials img"),
    "Dropped files must appear in the message",
  );
  const [image] = [...uploads.values()].filter(
    ({ mediaType }) => mediaType === "image/png",
  );
  const bitmap = await createImageBitmap(new Blob([image.data]));
  check(
    bitmap.width === 2048 && bitmap.height === 1024,
    "Large images must be scaled down before they are saved",
  );
  check(!send.disabled, "Files alone are enough to send");

  accept = false;
  await type("Compare these");
  await press("Enter");
  await until(
    () => input.value === "Compare these" && chips().length === 2,
    "A message that was not saved must come back with its files",
  );
  accept = true;
  const remove = query('[aria-label="Remove plan.md"]');
  await act(async () => remove.click());
  check(
    chips().length === 1 &&
      discarded.length === 1 &&
      document.activeElement === input,
    "Removing a file must delete it and return to the message field",
  );
  await press("Enter");
  await settle();
  check(
    sent.at(-1).attachmentIds.length === 1 && chips().length === 0,
    "Only the remaining file is sent",
  );

  for (const [file, message] of [
    [new File(["%PDF"], "report.pdf"), "can’t read PDFs yet"],
    [new File(["no"], "photo.heic", { type: "image/heic" }), "PNG or JPEG"],
    [new File(["x".repeat(70_000)], "log.txt"), "up to 64 KB"],
    [await picture(4, 4, "dot.png"), "too small"],
  ]) {
    await drop(file);
    await until(
      () => query('[role="alert"]')?.textContent.includes(message),
      `A file Lumen cannot use must explain why: ${message}`,
    );
    check(chips().length === 0, "A refused file must not stay in the message");
  }
  await drop(
    new File(["%PDF"], "report.pdf"),
    new File(["x".repeat(70_000)], "log.txt"),
  );
  await until(
    () =>
      ["can’t read PDFs yet", "up to 64 KB"].every((message) =>
        query('[role="alert"]')?.textContent.includes(message),
      ),
    "Every refused file must explain why",
  );
  await drop(
    ...Array.from({ length: 6 }, (_, i) => new File(["x"], `${i}.txt`)),
  );
  await until(() => chips().length === 5, "Five files fit in a message");
  check(
    query('[role="alert"]').textContent.includes("up to 5 files"),
    "Extra files must be reported",
  );
  check(
    document.documentElement.scrollWidth <= innerWidth,
    "Files must not widen the window",
  );

  const [id, details] = [...uploads].find(
    ([, { mediaType }]) => mediaType === "image/png",
  );
  await act(async () =>
    root.render(
      React.createElement(
        "div",
        { className: "bubble bubble-user" },
        React.createElement(MessageMaterials, {
          attachments: [
            { id, name: details.name, mediaType: details.mediaType },
            { id: "gone", name: "lost.png", mediaType: "image/png" },
          ],
          references: [
            { title: "Groceries", label: "Notes", icon: "bookmark" },
          ],
          loadPreview: (key) =>
            key === "gone" ? Promise.resolve(null) : materials.preview(key),
        }),
      ),
    ),
  );
  await until(() => query("img[alt='wide.png']"), "A sent image must be shown");
  const shown = query(".message-materials").textContent;
  check(
    shown.includes("lost.png (image unavailable)") &&
      shown.includes("Groceries"),
    "A missing image must be named and items must stay visible",
  );
  await act(async () => root.unmount());
  query("#result").textContent =
    "PASS: mentions, keyboard selection, files, limits, failed sends and sent materials";
} catch (error) {
  query("#result").textContent = `FAIL: ${error.message}`;
  console.error(error);
}
