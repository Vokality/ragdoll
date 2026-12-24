import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionReferenceProvider } from "@vokality/ragdoll-extensions";
import type { AttachmentUpload } from "../../shared/message-materials.js";
import { AttachmentRepository } from "../infrastructure/attachment-repository.js";
import { configuredAgent } from "../test-support/configured-agent.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { AttachmentService } from "./attachment-service.js";
import { ChatApplicationService } from "./chat-application-service.js";
import { readMessageContents } from "./message-content.js";
import { MessageMaterialService } from "./message-material-service.js";
import { ReferenceService } from "./reference-service.js";

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1,
]);
const quiet = {
  debug: () => {},
  warn: () => {},
  error: () => {},
  info: () => {},
};
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true })),
  );
});

async function createFiles() {
  const directory = await mkdtemp(join(tmpdir(), "lumen-attachments-"));
  directories.push(directory);
  return {
    directory,
    attachments: new AttachmentService(new AttachmentRepository(directory)),
  };
}

function textFile(name: string, text: string): AttachmentUpload {
  return {
    name,
    mediaType: "text/plain",
    data: new TextEncoder().encode(text),
  };
}

function notes(
  overrides: Partial<ExtensionReferenceProvider> = {},
): ExtensionReferenceProvider {
  return {
    id: "notes",
    label: "Notes",
    icon: "bookmark",
    search: () => [{ id: "groceries", title: "Groceries", detail: "Today" }],
    read: (id) =>
      id === "groceries" ? { title: "Groceries", text: "Milk, eggs" } : null,
    ...overrides,
  };
}

function references(...providers: ExtensionReferenceProvider[]) {
  return new ReferenceService(
    {
      getReferenceProviders: () =>
        providers.map((provider) => ({ extensionId: "app", provider })),
    },
    quiet,
  );
}

const groceries = {
  extensionId: "app",
  providerId: "notes",
  itemId: "groceries",
};

describe("attachments", () => {
  test("keeps an image and a text file, readable by the model and the screen", async () => {
    const { attachments } = await createFiles();
    const image = await attachments.add({
      name: "desk.png",
      mediaType: "image/png",
      data: PNG,
    });
    const text = await attachments.add(textFile("plan.md", "# Plan"));
    const dataUrl = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;
    expect(await attachments.read(image)).toBe(dataUrl);
    expect(await attachments.preview(image.id)).toBe(dataUrl);
    expect(await attachments.read(text)).toBe("# Plan");
    expect(await attachments.preview(text.id)).toBeNull();
  });

  test("rejects files whose contents do not match and stores nothing", async () => {
    const { attachments, directory } = await createFiles();
    const add = (upload: AttachmentUpload) => attachments.add(upload);
    await expect(
      add({
        name: "fake.png",
        mediaType: "image/png",
        data: new Uint8Array(9),
      }),
    ).rejects.toThrow("“fake.png” isn’t a PNG or JPEG image.");
    await expect(
      add({ name: "app.bin", mediaType: "text/plain", data: PNG }),
    ).rejects.toThrow("“app.bin” has no text Lumen can read.");
    await expect(add(textFile("blank.txt", "  \n"))).rejects.toThrow("no text");
    await expect(
      add(textFile("log.txt", "x".repeat(65 * 1024))),
    ).rejects.toThrow("Text files can be up to 64 KB.");
    expect(await readdir(directory)).toEqual([]);
  });

  test("drops the oldest unsent file when closed drafts left too many", async () => {
    const { attachments, directory } = await createFiles();
    const added = [];
    for (let index = 0; index < 21; index += 1)
      added.push(await attachments.add(textFile(`${index}.txt`, "Draft")));
    const kept = added.slice(1).map(({ id }) => id);
    expect((await readdir(directory)).sort()).toEqual([...kept].sort());
    expect(attachments.getUnsent(kept)).toHaveLength(20);
  });

  test("removes a file from a draft but not from a sent message", async () => {
    const { attachments, directory } = await createFiles();
    const draft = await attachments.add(textFile("draft.txt", "Draft"));
    const sent = await attachments.add(textFile("sent.txt", "Sent"));
    attachments.markSent([sent.id]);
    await attachments.discard(draft.id);
    await attachments.discard(sent.id);
    expect(await readdir(directory)).toEqual([sent.id]);
    expect(() => attachments.getUnsent([draft.id])).toThrow(
      "no longer available",
    );
  });
});

describe("references", () => {
  test("lists items from every working provider", async () => {
    const service = references(
      notes(),
      notes({
        id: "broken",
        search: () => {
          throw new Error("No storage");
        },
      }),
    );
    expect(await service.search("gro")).toEqual([
      {
        ...groceries,
        title: "Groceries",
        detail: "Today",
        label: "Notes",
        icon: "bookmark",
      },
    ]);
  });

  test("offers titles that start with the query before other matches", async () => {
    const titled = (id: string, ...titles: string[]) =>
      notes({
        id,
        search: () => titles.map((title) => ({ id: title, title })),
      });
    const service = references(
      titled("tasks", "Renew passport", "Book the port tour"),
      titled("decks", "Portuguese basics"),
    );
    const titles = async (query: string) =>
      (await service.search(query)).map(({ title }) => title);
    expect(await titles("Port")).toEqual([
      "Portuguese basics",
      "Book the port tour",
      "Renew passport",
    ]);
    expect(await titles("")).toEqual([
      "Renew passport",
      "Book the port tour",
      "Portuguese basics",
    ]);
  });

  test("explains a missing item, a failed read and an extension that is off", async () => {
    const { signal } = new AbortController();
    const service = references(
      notes(),
      notes({ id: "broken", read: () => Promise.reject(new Error("Disk")) }),
    );
    await expect(
      service.read({ ...groceries, itemId: "gone" }, signal),
    ).rejects.toThrow("no longer exists");
    await expect(
      service.read({ ...groceries, providerId: "broken" }, signal),
    ).rejects.toThrow("couldn’t read an item from Notes");
    await expect(
      service.read({ ...groceries, extensionId: "other" }, signal),
    ).rejects.toThrow("Turn it on");
  });

  test("shortens a long item", async () => {
    const service = references(
      notes({ read: () => ({ title: "Log", text: "x".repeat(20_000) }) }),
    );
    const { text } = await service.read(
      groceries,
      new AbortController().signal,
    );
    expect(text.length).toBeLessThan(8_200);
    expect(text).toContain("Shortened");
  });
});

describe("a message with files and items", () => {
  async function createChat(provider = notes()) {
    const { attachments, directory } = await createFiles();
    const storage = createInMemoryStorageRepository();
    const seen: string[] = [];
    const chat = new ChatApplicationService(
      storage,
      new MessageMaterialService(attachments, references(provider)),
      configuredAgent({
        async runUserTurn(_key, conversation, events) {
          const contents = await readMessageContents(conversation, attachments);
          seen.push(JSON.stringify([...contents.values()]));
          await events.onMessage({ content: "Done", phase: "final_answer" });
        },
        runEventTurn: async () => ({ disposition: "silent" }),
      }),
      () => {},
      (error) => {
        throw error;
      },
    );
    return { attachments, directory, storage, chat, seen };
  }
  const events = { streamingText: () => {}, streamEnded: () => {} };

  test("saves them, shows them and sends them to the model", async () => {
    const { attachments, storage, chat, seen } = await createChat();
    const file = await attachments.add(textFile("plan.md", "Ship Friday"));
    expect(
      await chat.sendMessage(
        {
          id: crypto.randomUUID(),
          content: "",
          attachmentIds: [file.id],
          references: [groceries],
        },
        events,
      ),
    ).toEqual({ success: true });
    expect(storage.snapshot().conversation[0]).toMatchObject({
      role: "user",
      content: "",
      attachments: [file],
      references: [{ title: "Groceries", text: "Milk, eggs" }],
    });
    expect((await chat.getConversation())[0]).toEqual({
      id: expect.any(String),
      role: "user",
      content: "",
      attachments: [file],
      references: [{ title: "Groceries", label: "Notes", icon: "bookmark" }],
    });
    expect(seen[0]).toContain("Ship Friday");
    expect(seen[0]).toContain("Milk, eggs");
  });

  test("saves nothing when an item is gone, so the draft can be sent again", async () => {
    let exists = false;
    const { attachments, storage, chat } = await createChat(
      notes({
        read: () => (exists ? { title: "Groceries", text: "Milk" } : null),
      }),
    );
    const file = await attachments.add(textFile("plan.md", "Ship Friday"));
    const message = {
      id: crypto.randomUUID(),
      content: "Compare",
      attachmentIds: [file.id],
      references: [groceries],
    };
    const failed = await chat.sendMessage(message, events);
    expect(failed).toMatchObject({ success: false });
    expect(failed).not.toHaveProperty("saved", true);
    expect(storage.snapshot().conversation).toEqual([]);
    exists = true;
    expect(await chat.sendMessage(message, events)).toEqual({ success: true });
  });

  test("sends nothing when stopped while an item is being read", async () => {
    const reading = Promise.withResolvers<void>();
    const { storage, chat } = await createChat(
      notes({
        read: () => {
          reading.resolve();
          return new Promise(() => {});
        },
      }),
    );
    const sending = chat.sendMessage(
      {
        id: crypto.randomUUID(),
        content: "Compare",
        attachmentIds: [],
        references: [groceries],
      },
      events,
    );
    await reading.promise;
    chat.cancelActiveTurn();
    expect(await sending).toEqual({
      success: false,
      error: "Stopped before the message was sent.",
    });
    expect(storage.snapshot().conversation).toEqual([]);
  });

  test("replays the newest text that fits and names what it leaves out", async () => {
    const { attachments } = await createFiles();
    const conversation = [];
    for (const id of ["older", "newer"])
      conversation.push({
        id,
        role: "user" as const,
        content: "Read",
        attachments: [
          await attachments.add(textFile(`${id}.txt`, "x".repeat(60_000))),
        ],
      });
    const contents = await readMessageContents(conversation, attachments);
    expect(JSON.stringify(contents.get("newer"))).toContain("x".repeat(60_000));
    const older = JSON.stringify(contents.get("older"));
    expect(older).toContain("no longer included");
    expect(older).not.toContain("xxx");
  });

  test("deletes files with the chat, and leftovers at the next start", async () => {
    const { attachments, directory, chat } = await createChat();
    const sent = await attachments.add(textFile("a.txt", "A"));
    await chat.sendMessage(
      {
        id: crypto.randomUUID(),
        content: "Read",
        attachmentIds: [sent.id],
        references: [],
      },
      events,
    );
    const unsent = await attachments.add(textFile("b.txt", "B"));
    await chat.clearConversation();
    expect(await readdir(directory)).toEqual([unsent.id]);
    await new MessageMaterialService(
      new AttachmentService(new AttachmentRepository(directory)),
      references(),
    ).retain([]);
    expect(await readdir(directory)).toEqual([]);
  });

  test("replays the five newest images and says which are missing", async () => {
    const { attachments, directory } = await createFiles();
    const conversation = [];
    for (let index = 0; index < 7; index += 1) {
      const image = await attachments.add({
        name: `${index}.png`,
        mediaType: "image/png",
        data: PNG,
      });
      conversation.push({
        id: `message-${index}`,
        role: "user" as const,
        content: "Look",
        attachments: [image],
      });
      if (index === 6) await unlink(join(directory, image.id));
    }
    const contents = await readMessageContents(conversation, attachments);
    const images = [...contents].flatMap(([id, parts]) =>
      parts.some(({ type }) => type === "input_image") ? [id] : [],
    );
    expect(images.sort()).toEqual([
      "message-2",
      "message-3",
      "message-4",
      "message-5",
    ]);
    expect(JSON.stringify(contents.get("message-0"))).toContain(
      "no longer included",
    );
    expect(JSON.stringify(contents.get("message-6"))).toContain(
      "could not be read",
    );
  });
});
