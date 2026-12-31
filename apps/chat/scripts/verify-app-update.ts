import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { version } from "../package.json";

const platform = z.enum(["mac", "win", "linux"]);
const metadata = z.object({
  version: z.string(),
  files: z.array(
    z.object({
      url: z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/),
      sha512: z.string().min(1),
    }),
  ),
});

/** Check the builder's output before any platform reaches the public release. */
export async function verifyAppUpdate(
  dir: string,
  target: z.infer<typeof platform>,
  expected: string,
) {
  const channel = target === "win" ? "latest.yml" : `latest-${target}.yml`;
  const manifest = metadata.parse(
    Bun.YAML.parse(await Bun.file(join(dir, channel)).text()),
  );
  if (manifest.version !== expected)
    throw new Error(`Wrong version in ${channel}`);
  const installers = {
    mac: ["mac-arm64.zip", "mac-x64.zip"],
    win: ["win-x64-setup.exe"],
    linux: ["linux-x86_64.AppImage"],
  };
  for (const suffix of installers[target]) {
    const name = `Lumen-${expected}-${suffix}`;
    if (!manifest.files.some((file) => file.url === name))
      throw new Error(`${channel} is missing ${name}`);
    if (target !== "linux" && !Bun.file(join(dir, name + ".blockmap")).size)
      throw new Error(`Missing block map for ${name}`);
  }
  for (const { url, sha512 } of manifest.files) {
    const file = Bun.file(join(dir, url));
    if (!file.size) throw new Error(`Missing release file ${url}`);
    const hash = createHash("sha512");
    for await (const chunk of file.stream()) hash.update(chunk);
    if (hash.digest("base64") !== sha512)
      throw new Error(`Checksum mismatch for ${url}`);
  }
}

if (import.meta.main)
  await verifyAppUpdate("release", platform.parse(Bun.argv[2]), version);
