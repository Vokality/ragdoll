import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  createOperationQueue,
  type HostStorageCapability,
} from "@vokality/ragdoll-extensions";
import { writePrivateFile } from "./write-private-file.js";

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const MISSING = "missing";
const NO_ROOM =
  "This extension has no room left for saved data. Remove something first.";

function entrySize(key: string, json: string | undefined): number {
  return json === undefined ? 0 : JSON.stringify(key).length + 1 + json.length;
}

function documentSize(entriesSize: number, count: number): number {
  return 2 + entriesSize + Math.max(0, count - 1);
}

export class ExtensionStorage {
  private readonly documents = new Map<string, StoredDocument>();
  private readonly rootPath: string;

  constructor(rootPath: string) {
    this.rootPath = rootPath;
  }

  forExtension(
    extensionId: string,
    maxCharacters = Number.POSITIVE_INFINITY,
  ): HostStorageCapability {
    if (
      !extensionId ||
      extensionId === "." ||
      extensionId === ".." ||
      /[\\/\0]/.test(extensionId)
    ) {
      throw new Error("Invalid extension storage owner");
    }
    const document =
      this.documents.get(extensionId) ??
      new StoredDocument(
        join(this.rootPath, extensionId, "storage.json"),
        maxCharacters,
      );
    this.documents.set(extensionId, document);
    const assertOwner = (requestedExtensionId: string): void => {
      if (requestedExtensionId !== extensionId) {
        throw new Error(
          `Extension '${extensionId}' cannot access '${requestedExtensionId}' storage`,
        );
      }
    };

    return {
      read: async (requestedExtensionId: string, key: string) => {
        assertOwner(requestedExtensionId);
        return document.read(key);
      },
      write: async (
        requestedExtensionId: string,
        key: string,
        value: unknown,
      ) => {
        assertOwner(requestedExtensionId);
        const json = JSON.stringify(value);
        if (json === undefined)
          throw new Error("Extension storage requires a JSON value");
        await document.change(key, json);
      },
      delete: async (requestedExtensionId: string, key: string) => {
        assertOwner(requestedExtensionId);
        await document.change(key, undefined);
      },
      list: async (requestedExtensionId: string) => {
        assertOwner(requestedExtensionId);
        return document.list();
      },
    };
  }
}

interface Change {
  key: string;
  json: string | undefined;
  resolve(): void;
  reject(reason: unknown): void;
}

class StoredDocument {
  private loaded:
    | {
        version: string;
        values: ReadonlyMap<string, string>;
        entriesSize: number;
      }
    | undefined;
  private waiting: Change[] = [];
  private readonly enqueue = createOperationQueue().enqueue;

  private readonly path: string;
  private readonly maxCharacters: number;

  constructor(path: string, maxCharacters: number) {
    this.path = path;
    this.maxCharacters = maxCharacters;
  }

  read(key: string): Promise<unknown> {
    return this.enqueue(async () => {
      const json = (await this.load()).values.get(key);
      return json === undefined ? undefined : JSON.parse(json);
    });
  }

  list(): Promise<string[]> {
    return this.enqueue(async () => [...(await this.load()).values.keys()]);
  }

  /** Changes queued together share one disk flush. */
  change(key: string, json: string | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ key, json, resolve, reject });
      if (this.waiting.length === 1) void this.enqueue(() => this.save());
    });
  }

  private async save(): Promise<void> {
    const changes = this.waiting.splice(0);
    try {
      const current = await this.load();
      const values = new Map(current.values);
      let entriesSize = current.entriesSize;
      let changed = false;
      for (const { key, json, reject } of changes) {
        const previous = values.get(key);
        if (json === previous) continue;
        const nextCount =
          values.size +
          (previous === undefined ? 1 : json === undefined ? -1 : 0);
        const nextEntriesSize =
          entriesSize - entrySize(key, previous) + entrySize(key, json);
        const currentTotal = documentSize(entriesSize, values.size);
        const nextTotal = documentSize(nextEntriesSize, nextCount);
        if (nextTotal > this.maxCharacters && nextTotal > currentTotal) {
          reject(new Error(NO_ROOM));
          continue;
        }
        if (json === undefined) values.delete(key);
        else values.set(key, json);
        entriesSize = nextEntriesSize;
        changed = true;
      }
      if (changed) {
        const entries: string[] = [];
        for (const [key, json] of values) {
          entries.push(`${JSON.stringify(key)}:${json}`);
        }
        await writePrivateFile(this.path, `{${entries.join(",")}}`);
        this.loaded = {
          version: await this.readVersion(),
          values,
          entriesSize,
        };
      }
      for (const { resolve } of changes) resolve();
    } catch (error) {
      for (const { reject } of changes) reject(error);
    }
  }

  private async load() {
    const version = await this.readVersion();
    if (this.loaded?.version === version) return this.loaded;
    this.loaded = undefined;
    const values = new Map<string, string>();
    let entriesSize = 0;
    if (version !== MISSING) {
      const parsed: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (!isRecord(parsed))
        throw new Error(`Invalid storage document at ${this.path}`);
      for (const [key, value] of Object.entries(parsed)) {
        const json = JSON.stringify(value);
        values.set(key, json);
        entriesSize += entrySize(key, json);
      }
    }
    this.loaded = { version, values, entriesSize };
    return this.loaded;
  }

  private async readVersion(): Promise<string> {
    try {
      const { ino, mtimeMs, size } = await stat(this.path);
      return `${ino} ${mtimeMs} ${size}`;
    } catch (error) {
      if (isMissingFile(error)) return MISSING;
      throw error;
    }
  }
}
