import { $ } from "bun";
import { expect, it } from "bun:test";
import {
  makeTemporaryDirectory,
  removeDirectory,
} from "../test-support/temporary-directory.js";
import { findPackageFile } from "./package-files.js";

it("finds files of the package only", async () => {
  const root = await makeTemporaryDirectory("lumen-package-files");
  try {
    const path = `${root}/package`;
    await $`mkdir -p ${path}/folder`.quiet();
    await Bun.write(`${root}/outside.js`, "outside");
    await Bun.write(`${path}/index.js`, "inside");
    await $`ln -s ${root}/outside.js ${path}/link.js`.quiet();
    const found = await findPackageFile(path, "index.js");
    expect(await Bun.file(found).text()).toBe("inside");
    for (const name of ["../outside.js", "link.js", "folder", "missing.js", ""])
      await expect(findPackageFile(path, name)).rejects.toThrow();
  } finally {
    await removeDirectory(root);
  }
});
