import type {
  StorageData,
  StorageInput,
  StorageRepository,
  StorageSnapshot,
} from "../infrastructure/storage-repository.js";
import {
  changeStorage,
  freezeSnapshot,
  storageSchema,
} from "../infrastructure/storage-repository.js";

export interface InMemoryStorageRepository extends StorageRepository {
  snapshot(): StorageData;
}

export function createInMemoryStorageRepository(
  initial: StorageInput = {},
): InMemoryStorageRepository {
  let data: StorageSnapshot = freezeSnapshot(storageSchema.parse(initial));

  return {
    filePath: "in-memory",
    read: async () => data,
    update: async (mutator) => (data = changeStorage(data, mutator)),
    snapshot: () => storageSchema.parse(structuredClone(data)),
  };
}
