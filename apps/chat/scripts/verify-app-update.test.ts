import { afterEach, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyAppUpdate } from "./verify-app-update.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function fixture(channel: string, suffixes: string[]) {
  const dir = await mkdtemp(join(tmpdir(), "lumen-release-"));
  dirs.push(dir);
  const files = [];
  for (const suffix of suffixes) {
    const url = "Lumen-1.0.0-" + suffix;
    await Bun.write(join(dir, url), suffix);
    files.push({
      url,
      sha512: createHash("sha512").update(suffix).digest("base64"),
    });
  }
  await Bun.write(
    join(dir, channel),
    Bun.YAML.stringify({ version: "1.0.0", files }),
  );
  return dir;
}

it("rejects a release with either Mac architecture missing", async () => {
  const dir = await fixture("latest-mac.yml", ["mac-arm64.zip"]);
  await Bun.write(join(dir, "Lumen-1.0.0-mac-arm64.zip.blockmap"), "map");
  await expect(verifyAppUpdate(dir, "mac", "1.0.0")).rejects.toThrow(
    "mac-x64.zip",
  );
});

it("requires an NSIS installer and its block map, even when a portable app exists", async () => {
  const portable = await fixture("latest.yml", ["win-x64-portable.exe"]);
  await expect(verifyAppUpdate(portable, "win", "1.0.0")).rejects.toThrow(
    "setup.exe",
  );
  const dir = await fixture("latest.yml", ["win-x64-setup.exe"]);
  await expect(verifyAppUpdate(dir, "win", "1.0.0")).rejects.toThrow(
    "block map",
  );
  await Bun.write(join(dir, "Lumen-1.0.0-win-x64-setup.exe.blockmap"), "map");
  await verifyAppUpdate(dir, "win", "1.0.0");
});

it("checks the release version and the content of each file in a Linux feed", async () => {
  const dir = await fixture("latest-linux.yml", [
    "linux-x86_64.AppImage",
    "linux-amd64.deb",
  ]);
  await verifyAppUpdate(dir, "linux", "1.0.0");
  await expect(verifyAppUpdate(dir, "linux", "1.1.0")).rejects.toThrow(
    "Wrong version",
  );
  await Bun.write(join(dir, "Lumen-1.0.0-linux-amd64.deb"), "different");
  await expect(verifyAppUpdate(dir, "linux", "1.0.0")).rejects.toThrow(
    "Checksum mismatch",
  );
});
