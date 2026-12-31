import { describe, expect, it } from "bun:test";
import type { DraftMaterialService } from "./draft-material-service";
import { DraftMaterialService as DraftMaterialServiceImpl } from "./draft-material-service";
import { ExperienceService } from "./experience-service";

describe("DraftMaterialService", () => {
  it("prepares uploads, forwards previews and searches, and reports discard failures", async () => {
    const errors: unknown[] = [];
    const discarded: string[] = [];
    const service: DraftMaterialService = new DraftMaterialServiceImpl(
      {
        addAttachment: async (upload) => ({
          id: "att-1",
          name: upload.name,
          mediaType: upload.mediaType,
        }),
        discardAttachment: async (id) => {
          discarded.push(id);
          throw new Error("cannot delete");
        },
        getAttachmentPreview: async (id) => `data:text/plain,${id}`,
        searchReferences: async (query) => [
          {
            extensionId: "notes",
            providerId: "notes",
            itemId: "1",
            title: `Match ${query}`,
            label: "Notes",
            icon: "bookmark",
          },
        ],
      },
      async (file) => ({
        name: file.name,
        mediaType: "text/plain",
        data: new Uint8Array([104, 101, 108, 108, 111]),
      }),
      (error) => errors.push(error),
    );

    const attached = await service.attach(new File(["hello"], "note.txt"));
    expect(attached.id).toBe("att-1");
    expect(await service.preview("att-1")).toBe("data:text/plain,att-1");
    expect((await service.search("plan"))[0]?.title).toBe("Match plan");

    service.discard("att-1");
    await Bun.sleep(0);
    expect(discarded).toEqual(["att-1"]);
    expect(errors).toHaveLength(1);
  });
});

describe("ExperienceService", () => {
  it("prefers live watch updates over slower initial reads and throws when cancel fails", async () => {
    const initialRead = Promise.withResolvers<boolean>();
    const blockedListeners = new Set<(value: boolean) => void>();
    const experienceListeners = new Set<() => void>();
    let snapshotVersion = 0;

    const service = new ExperienceService({
      getHostPresentation: async () => ({ offline: false, motion: "full" }),
      onHostPresentationChanged: () => () => {},
      refreshConnectivity: async () => {},
      getToolActivity: async () => null,
      onToolActivityChanged: () => () => {},
      getNotificationsBlocked: () => initialRead.promise,
      getAppUpdate: async () => null,
      onAppUpdateChanged: () => () => {},
      checkAppUpdate: async () => {},
      applyAppUpdate: async () => {},
      onNotificationsBlockedChanged: (cb) => {
        blockedListeners.add(cb);
        return () => {
          blockedListeners.delete(cb);
        };
      },
      getStoppedExtension: async () => null,
      onStoppedExtensionChanged: () => () => {},
      getExperience: async () => ({
        busy: false,
        needsFirstAction: false,
        error: null,
        profile: {
          name: `User ${++snapshotVersion}`,
          nameDeclined: false,
          notes: [],
          longTermSummary: null,
          checkInsEnabled: true,
          revision: snapshotVersion,
        },
      }),
      beginExperience: async () => {},
      saveProfile: async () => {},
      onExperienceChanged: (cb) => {
        experienceListeners.add(cb);
        return () => {
          experienceListeners.delete(cb);
        };
      },
      onCharacterReaction: () => () => {},
      cancelMessage: async () => ({ success: false, error: "Nothing running" }),
    });

    const seen: boolean[] = [];
    const stopWatch = service.watchNotificationsBlocked(
      (value) => seen.push(value),
      (error) => {
        throw error;
      },
    );
    for (const listener of blockedListeners) listener(true);
    initialRead.resolve(false);
    await Bun.sleep(0);
    expect(seen).toEqual([true]);
    stopWatch();
    expect(blockedListeners.size).toBe(0);

    const stopStart = service.start((error) => {
      throw error;
    });
    await Bun.sleep(0);
    expect(service.getSnapshot()?.profile.name).toBe("User 2");
    for (const listener of experienceListeners) listener();
    await Bun.sleep(0);
    expect(service.getSnapshot()?.profile.name).toBe("User 3");
    stopStart();
    expect(experienceListeners.size).toBe(0);

    await expect(service.cancel()).rejects.toThrow("Nothing running");
  });
});
