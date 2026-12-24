import { afterEach, expect, it } from "bun:test";
import {
  ATTACHMENTS_FOLDER,
  AttachmentRepository,
} from "../infrastructure/attachment-repository.js";
import {
  createStorageRepository,
  UnreadableStorageError,
} from "../infrastructure/storage-repository.js";
import {
  listDirectory,
  makeTemporaryDirectory,
  removeDirectory,
} from "../test-support/temporary-directory.js";
import { prepareStorage } from "./storage-recovery.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(removeDirectory));
});

async function savedAs(contents: string) {
  const root = await makeTemporaryDirectory("lumen-recovery");
  roots.push(root);
  const storage = createStorageRepository(root);
  await Bun.write(storage.filePath, contents);
  return { root, storage };
}

for (const [problem, contents] of [
  ["cut short", '{"settings":'],
  ["from a newer version", JSON.stringify({ somethingNew: [1, 2] })],
] as const)
  it(`starts empty when asked and keeps a file that is ${problem}`, async () => {
    const { root, storage } = await savedAs(contents);
    const errors: unknown[] = [];
    const ready = await prepareStorage(storage, async (error) => {
      errors.push(error);
      return "start-empty";
    });
    expect(ready).toBe(true);
    expect(errors).toEqual([expect.any(UnreadableStorageError)]);
    await storage.update((draft) => {
      draft.settings.theme = "robot";
    });
    expect((await createStorageRepository(root).read()).settings.theme).toBe(
      "robot",
    );
    const kept = (await listDirectory(root)).filter((name) =>
      name.startsWith("chat-storage.unreadable-"),
    );
    expect(kept).toHaveLength(1);
    expect(await Bun.file(`${root}/${kept[0]}`).text()).toBe(contents);
  });

it("keeps the attachments of a chat it cannot read", async () => {
  const { root, storage } = await savedAs("damaged");
  await Bun.write(`${root}/${ATTACHMENTS_FOLDER}/photo`, "pixels");
  await prepareStorage(storage, async () => "start-empty");
  // The new chat uses none of them, so its own cleanup removes what it finds.
  await new AttachmentRepository(`${root}/${ATTACHMENTS_FOLDER}`).retain(
    new Set(),
  );
  const [kept] = (await listDirectory(root)).filter((name) =>
    name.startsWith(`${ATTACHMENTS_FOLDER}.unreadable-`),
  );
  expect(await Bun.file(`${root}/${kept}/photo`).text()).toBe("pixels");
});

it("changes nothing when the user quits instead", async () => {
  const { root, storage } = await savedAs("damaged");
  expect(await prepareStorage(storage, async () => "quit")).toBe(false);
  expect(await listDirectory(root)).toEqual(["chat-storage.json"]);
  expect(await Bun.file(storage.filePath).text()).toBe("damaged");
});

it("does not ask about data it can read, or has not saved yet", async () => {
  const { storage } = await savedAs("{}");
  await Bun.file(storage.filePath).delete();
  expect(
    await prepareStorage(storage, () => {
      throw new Error("Not expected");
    }),
  ).toBe(true);
});
