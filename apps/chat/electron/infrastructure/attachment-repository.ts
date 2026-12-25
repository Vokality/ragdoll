import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { writePrivateFile } from "./write-private-file.js";

function isMissing(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, "code") === "ENOENT";
}

/** Beside the saved chat, which lists the attachments it uses. */
export const ATTACHMENTS_FOLDER = "attachments";

/** Private files for attachments, each named by its attachment ID. */
export class AttachmentRepository {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  save(id: string, data: Uint8Array): Promise<void> {
    return writePrivateFile(join(this.directory, id), data);
  }

  /** Null when the file is gone. */
  async read(id: string): Promise<Uint8Array | null> {
    try {
      return await readFile(join(this.directory, id));
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    await rm(join(this.directory, id), { force: true });
  }

  /** Delete every file that is not listed. */
  async retain(ids: ReadonlySet<string>): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
    await Promise.all(
      names.filter((name) => !ids.has(name)).map((name) => this.remove(name)),
    );
  }
}
