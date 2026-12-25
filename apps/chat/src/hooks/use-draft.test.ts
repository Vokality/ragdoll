import { describe, expect, it } from "bun:test";
import { act } from "react";
import {
  MAX_ATTACHMENTS,
  type Attachment,
} from "../../shared/message-materials";
import { renderHook } from "./test-hook-harness";
import { useDraft, type DraftMaterials } from "./use-draft";

describe("useDraft", () => {
  it("enforces MAX_ATTACHMENTS across rapid back-to-back attach calls and discards overflow on failed send restore", async () => {
    let counter = 0;
    const pending = new Map<
      string,
      ReturnType<typeof Promise.withResolvers<Attachment>>
    >();
    const attachedNames: string[] = [];
    const discardedIds: string[] = [];

    const materials: DraftMaterials = {
      attach: (file) => {
        attachedNames.push(file.name);
        const slot = Promise.withResolvers<Attachment>();
        pending.set(file.name, slot);
        return slot.promise;
      },
      discard: (id) => {
        discardedIds.push(id);
      },
      preview: async () => null,
      search: async () => [],
    };

    const sendGate = Promise.withResolvers<boolean>();
    const hook = await renderHook(() =>
      useDraft(materials, () => sendGate.promise),
    );

    const makeFile = (name: string) =>
      new File(["x"], name, { type: "text/plain" });

    // Two rapid attach() calls within the same tick before React re-renders:
    // total accepted must never exceed MAX_ATTACHMENTS.
    const batch1 = Array.from({ length: MAX_ATTACHMENTS - 1 }, (_, i) =>
      makeFile(`a-${i}.txt`),
    );
    const batch2 = [makeFile("b-0.txt"), makeFile("b-overflow.txt")];
    await act(async () => {
      hook.current().attach(batch1);
      hook.current().attach(batch2);
    });
    expect(attachedNames).toHaveLength(MAX_ATTACHMENTS);
    expect(attachedNames).not.toContain("b-overflow.txt");
    expect(hook.current().problem).toContain(`${MAX_ATTACHMENTS}`);

    // Resolve all MAX_ATTACHMENTS uploads.
    await act(async () => {
      for (const [name, resolver] of pending) {
        resolver.resolve({
          id: `id-${++counter}`,
          name,
          mediaType: "text/plain",
        });
      }
      pending.clear();
    });
    expect(hook.current().attachments).toHaveLength(MAX_ATTACHMENTS);

    // Start send (clears draft), attach a new file while send is in flight, then fail send.
    let sending!: Promise<void>;
    await act(async () => {
      sending = hook.current().send();
    });
    await act(async () => {
      hook.current().attach([makeFile("during-send.txt")]);
    });
    await act(async () => {
      pending.get("during-send.txt")?.resolve({
        id: "id-during-send",
        name: "during-send.txt",
        mediaType: "text/plain",
      });
      pending.clear();
    });
    await act(async () => {
      sendGate.resolve(false);
      await sending;
    });

    // Overflow attachment dropped during failed-send merge must be discarded.
    expect(hook.current().attachments).toHaveLength(MAX_ATTACHMENTS);
    expect(discardedIds).toEqual(["id-during-send"]);

    await hook.unmount();
  });
});
