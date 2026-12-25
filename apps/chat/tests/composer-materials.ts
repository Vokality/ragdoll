import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { ChatDraft } from "../shared/conversation.ts";
import type {
  AttachmentUpload,
  ReferenceSuggestion,
} from "../shared/message-materials.ts";
import { DraftMaterialService } from "../src/application/draft-material-service.ts";
import { ChatInput } from "../src/components/chat-input.tsx";
import { MessageMaterials } from "../src/components/message-materials.tsx";
import { prepareAttachment } from "../src/infrastructure/prepare-attachment.ts";
import "../src/styles/global.css";
import {
  createFakeElectronAPI,
  mustElement,
  mustQuery,
} from "./fixture-fakes.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const root = createRoot(mustElement("root"));

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const settle = (ms = 0): Promise<void> =>
  act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
  });

const until = async (
  condition: () => unknown,
  message: string,
): Promise<void> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return;
    await settle(20);
  }
  throw new Error(message);
};

const uploads = new Map<string, AttachmentUpload>();
const discarded: string[] = [];
const items: ReferenceSuggestion[] = [
  "Groceries",
  "Garden plan",
  "Weekly review",
].map((title) => ({
  extensionId: "app",
  providerId: "notes",
  itemId: title,
  title,
  detail: "Today",
  label: "Notes",
  icon: "bookmark",
}));

const materials = new DraftMaterialService(
  createFakeElectronAPI({
    addAttachment: async ({ data, ...details }) => {
      const id = crypto.randomUUID();
      uploads.set(id, { data, ...details });
      return { id, ...details };
    },
    discardAttachment: async (id) => {
      discarded.push(id);
    },
    getAttachmentPreview: async (id) => {
      const upload = uploads.get(id);
      if (!upload) return null;
      const { mediaType, data } = upload;
      return mediaType === "text/plain"
        ? null
        : `data:${mediaType};base64,${btoa(String.fromCharCode(...data))}`;
    },
    searchReferences: async (text) =>
      items.filter(({ title }) =>
        title.toLowerCase().includes(text.toLowerCase()),
      ),
  }),
  prepareAttachment,
  (error) => {
    throw error;
  },
);

const sent: ChatDraft[] = [];
let accept = true;
let saving: Promise<void> = Promise.resolve();

async function type(value: string): Promise<void> {
  const input = mustQuery<HTMLTextAreaElement>("textarea");
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  if (!setValue) throw new Error("Missing textarea value setter");
  await act(async () => {
    setValue.call(input, value);
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(key: string): Promise<KeyboardEvent> {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    mustQuery<HTMLTextAreaElement>("textarea").dispatchEvent(event);
  });
  return event;
}

async function drop(...files: File[]): Promise<void> {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  await act(async () => {
    mustQuery<HTMLFormElement>("form").dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
    );
  });
}

async function picture(
  width: number,
  height: number,
  name: string,
): Promise<File> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Missing 2D canvas context");
  context.fillStyle = "teal";
  context.fillRect(0, 0, width, height);
  return new File([await canvas.convertToBlob()], name, { type: "image/png" });
}

const options = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('[role="option"]'),
];
const chips = (): HTMLLIElement[] => [
  ...document.querySelectorAll<HTMLLIElement>(".draft-materials > li"),
];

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
  const input = mustQuery<HTMLTextAreaElement>("textarea");
  const send = mustQuery<HTMLButtonElement>('[aria-label="Send message"]');

  await type("Read @");
  await until(() => options().length === 3, "@ must list items");
  check(
    mustQuery('[role="listbox"]').id === input.getAttribute("aria-controls") &&
      options()[0]?.id === input.getAttribute("aria-activedescendant"),
    "The message field must name the open list and its active item",
  );
  await press("ArrowDown");
  check(
    options()[1]?.getAttribute("aria-selected") === "true" &&
      input.getAttribute("aria-activedescendant") === options()[1]?.id,
    "Arrow keys must move through the items",
  );
  await press("ArrowUp");
  await press("ArrowUp");
  check(
    options()[2]?.getAttribute("aria-selected") === "true",
    "Moving up from the first item must reach the last",
  );
  await type("Read");
  await type("Read @");
  await until(() => options().length === 3, "A new @ must list items again");
  check(
    options()[0]?.getAttribute("aria-selected") === "true",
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
      !document.querySelector(".mention-popover"),
    "Picking an item must complete its name and add it to the message",
  );

  await type("Read Garden plan and @gro");
  await until(() => options().length === 1, "A second mention must search");
  await press("Escape");
  check(
    !document.querySelector(".mention-popover"),
    "Escape must close the list",
  );
  await press("Enter");
  await settle();
  const firstSent = sent[0];
  check(
    sent.length === 1 &&
      firstSent?.content === "Read Garden plan and @gro" &&
      JSON.stringify(firstSent.references) ===
        JSON.stringify([
          { extensionId: "app", providerId: "notes", itemId: "Garden plan" },
        ]) &&
      chips().length === 0,
    "Enter must send once the list is closed, with the items as targets",
  );

  // Stopped before it was sent, after the user started the next one.
  accept = false;
  let resolveStopped!: () => void;
  saving = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });
  await type("Read @gard");
  await until(() => options().length === 1, "A mention must search");
  await press("Enter");
  await press("Enter");
  check(input.value === "", "Sending must empty the message field");
  await type("And @groc");
  await until(() => options().length === 1, "The next message must search");
  await press("Enter");
  await act(async () => resolveStopped());
  await until(
    () =>
      input.value === "Read Garden plan \n\nAnd Groceries " &&
      chips().length === 2,
    "A message that was not sent must come back in front of the next one",
  );
  for (const chip of chips())
    await act(async () => mustQuery<HTMLButtonElement>("button", chip).click());
  accept = true;
  saving = Promise.resolve();

  await type("@zzz");
  await until(
    () =>
      document
        .querySelector(".mention-popover")
        ?.textContent?.includes("No items match"),
    "A search with no match must say so",
  );
  await type("");

  check(send.disabled, "An empty message cannot be sent");
  await drop(
    await picture(3000, 1500, "wide.png"),
    new File(["Ship Friday"], "plan.md"),
  );
  await until(
    () =>
      chips().length === 2 && document.querySelector(".draft-materials img"),
    "Dropped files must appear in the message",
  );
  const [image] = [...uploads.values()].filter(
    ({ mediaType }) => mediaType === "image/png",
  );
  if (!image) throw new Error("Missing uploaded PNG image");
  const bitmap = await createImageBitmap(
    new Blob([new Uint8Array(image.data)]),
  );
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
  const remove = mustQuery<HTMLButtonElement>('[aria-label="Remove plan.md"]');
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
    sent.at(-1)?.attachmentIds.length === 1 && chips().length === 0,
    "Only the remaining file is sent",
  );

  const refusedFiles: readonly [File, string][] = [
    [new File(["%PDF"], "report.pdf"), "can’t read PDFs yet"],
    [new File(["no"], "photo.heic", { type: "image/heic" }), "PNG or JPEG"],
    [new File(["x".repeat(70_000)], "log.txt"), "up to 64 KB"],
    [await picture(4, 4, "dot.png"), "too small"],
  ];
  for (const [file, message] of refusedFiles) {
    await drop(file);
    await until(
      () =>
        document
          .querySelector('[role="alert"]')
          ?.textContent?.includes(message),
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
        document
          .querySelector('[role="alert"]')
          ?.textContent?.includes(message),
      ),
    "Every refused file must explain why",
  );
  await drop(
    ...Array.from({ length: 6 }, (_, i) => new File(["x"], `${i}.txt`)),
  );
  await until(() => chips().length === 5, "Five files fit in a message");
  check(
    mustQuery('[role="alert"]').textContent?.includes("up to 5 files"),
    "Extra files must be reported",
  );
  check(
    document.documentElement.scrollWidth <= innerWidth,
    "Files must not widen the window",
  );

  const pngUpload = [...uploads].find(
    ([, { mediaType }]) => mediaType === "image/png",
  );
  if (!pngUpload) throw new Error("Missing uploaded PNG entry");
  const [id, details] = pngUpload;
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
  await until(
    () => document.querySelector("img[alt='wide.png']"),
    "A sent image must be shown",
  );
  const shown = mustQuery(".message-materials").textContent ?? "";
  check(
    shown.includes("lost.png (image unavailable)") &&
      shown.includes("Groceries"),
    "A missing image must be named and items must stay visible",
  );
  await act(async () => root.unmount());
  mustElement("result").textContent =
    "PASS: mentions, keyboard selection, files, limits, failed sends and sent materials";
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  console.error(error);
}
