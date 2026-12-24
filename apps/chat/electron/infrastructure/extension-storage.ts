import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { HostStorageCapability } from "@vokality/ragdoll-extensions";
import { writePrivateFile } from "./write-private-file.js";

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class ExtensionStorage {
  private readonly documents = new Map<string, StoredDocument>();
  constructor(private readonly rootPath: string) {}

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

/** The JSON text of each saved value, so reading one does not parse the others. */
type Values = ReadonlyMap<string, string>;

interface Change {
  key: string;
  /** Missing when the value is removed. */
  json: string | undefined;
  resolve(): void;
  reject(reason: unknown): void;
}

/** What one extension saved. One thing happens at a time. */
class StoredDocument {
  private loaded: { version: string; values: Values } | undefined;
  private waiting: Change[] = [];
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly path: string,
    private readonly maxCharacters: number,
  ) {}

  read(key: string): Promise<unknown> {
    return this.enqueue(async () => {
      const json = (await this.load()).get(key);
      return json === undefined ? undefined : JSON.parse(json);
    });
  }

  list(): Promise<string[]> {
    return this.enqueue(async () => [...(await this.load()).keys()]);
  }

  /** Changes that wait for the same save are written together. */
  change(key: string, json: string | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ key, json, resolve, reject });
      if (this.waiting.length === 1) void this.enqueue(() => this.save());
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.last.then(operation);
    this.last = result.catch(() => undefined);
    return result;
  }

  private async save(): Promise<void> {
    const changes = this.waiting.splice(0);
    try {
      const values = new Map(await this.load());
      let size = 0;
      for (const [key, json] of values) size += sizeOf(key, json);
      let changed = false;
      for (const { key, json, reject } of changes) {
        const previous = values.get(key);
        if (json === previous) continue;
        const next = size - sizeOf(key, previous) + sizeOf(key, json);
        // A smaller value always fits, also in a document that is already too large.
        if (next > this.maxCharacters && next > size) {
          reject(new Error(NO_ROOM));
          continue;
        }
        if (json === undefined) values.delete(key);
        else values.set(key, json);
        size = next;
        changed = true;
      }
      if (changed) {
        await writePrivateFile(this.path, serialize(values));
        this.loaded = { version: await this.readVersion(), values };
      }
      for (const { resolve } of changes) resolve();
    } catch (error) {
      for (const { reject } of changes) reject(error);
    }
  }

  /** Reads the file only if something else replaced it, such as an update. */
  private async load(): Promise<Values> {
    const version = await this.readVersion();
    if (this.loaded?.version === version) return this.loaded.values;
    this.loaded = undefined;
    const values = new Map<string, string>();
    if (version !== MISSING) {
      const parsed: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (!isRecord(parsed))
        throw new Error(`Invalid storage document at ${this.path}`);
      for (const [key, value] of Object.entries(parsed))
        values.set(key, JSON.stringify(value));
    }
    this.loaded = { version, values };
    return values;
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
const MISSING = "missing";
const NO_ROOM =
  "This extension has no room left for saved data. Remove something first.";

function sizeOf(key: string, json: string | undefined): number {
  return json === undefined ? 0 : key.length + json.length;
}

function serialize(values: Values): string {
  const entries = [...values].map(
    ([key, json]) => `${JSON.stringify(key)}:${json}`,
  );
  return `{${entries.join(",\n")}}`;
}
