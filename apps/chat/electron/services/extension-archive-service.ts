import { createHash } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import { extract } from "tar";

export class ExtensionArchiveService {
  private static readonly maxArchiveBytes = 50 * 1024 * 1024;
  private readonly request: (
    input: string,
    init?: RequestInit,
  ) => Promise<Response>;

  constructor(
    request: (input: string, init?: RequestInit) => Promise<Response>,
  ) {
    this.request = request;
  }

  async downloadAndExtract(
    downloadUrl: string,
    archivePath: string,
    destinationPath: string,
    expectedSha256?: string,
  ): Promise<void> {
    const response = await this.request(downloadUrl, {
      headers: { "User-Agent": "Lumen-Extension-Installer" },
      // Covers the whole download: 50 MB at about 170 KB a second.
      signal: AbortSignal.timeout(5 * 60_000),
    });
    if (!response.ok || !response.body) {
      throw new Error(
        "The extension couldn’t be downloaded. Try again in a few minutes.",
      );
    }
    await mkdir(destinationPath, { recursive: true });
    const archive = await open(archivePath, "w", 0o600);
    const reader = response.body.getReader();
    let receivedBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        receivedBytes += value.byteLength;
        if (receivedBytes > ExtensionArchiveService.maxArchiveBytes) {
          throw new Error(
            "That extension is larger than 50 MB, so Lumen can’t install it.",
          );
        }
        await archive.write(value);
      }
    } finally {
      await archive.close();
    }
    if (expectedSha256) {
      const actualSha256 = createHash("sha256")
        .update(await readFile(archivePath))
        .digest("hex");
      if (actualSha256 !== expectedSha256) {
        throw new Error(
          "The download doesn’t match what GitHub published, so Lumen didn’t install it. Try again.",
        );
      }
    }
    await extract({
      cwd: destinationPath,
      file: archivePath,
      preservePaths: false,
      strict: true,
      strip: 1,
    });
  }
}
