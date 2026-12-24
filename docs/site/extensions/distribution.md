# Testing and distribution

Test the built extension in isolation, publish a release archive on GitHub and install it from Lumen’s extension library.

## Validate the package

Run the extension's build, tests, and typecheck. Inside the monorepo, also run:

```bash
bun run lint
bun run verify:architecture
bun run verify:packages
```

`verify:packages` only checks the packages it lists, so add a new package to it. Test the built output, not just the TypeScript source: the identity, the declared capabilities, that the entry file exists, that dependencies resolve, and that the extension activates in the host you're targeting.

Cover invalid arguments, domain errors, disposing and reactivating, and persistence if the extension saves anything. Panels need a check at small card sizes. Changes that cross IPC need tests for serialization and action routing.

## Build a release archive

For a direct install from a repository URL, Lumen reads the latest release of a GitHub repository and picks the first asset whose name contains `ragdoll` and ends in `.tar.gz`. A repository URL with no such asset, or GitHub's source-code ZIP, won't install.

The archive must have a single top-level directory containing `package.json` and the built entry. The installer strips that directory when it extracts:

```text
package/
  package.json
  dist/
    index.js
    index.d.ts
```

The installer doesn't install dependencies, so the archive has to contain everything the extension needs at runtime. Workspace links from your checkout won't exist on another machine. Lumen loads an extension the way a browser loads a module, so an import such as `from "zod"` can’t be found at runtime. Bundle dependencies into the entry for the browser, for example with `bun build src/index.ts --target=browser --outdir=dist`, and keep only relative imports. See [the limits for installed extensions](./cards-and-host.md#limits-for-installed-extensions).

With the staged `package/` directory complete, create the archive from its parent directory:

```bash
tar -czf ragdoll-extension-word-count.tar.gz package
```

Attach the archive to a public, stable GitHub release tagged `v1.0.0` for version `1.0.0`, substituting your own version. Use the directory name `package/`, set `canDisable: true` and give the descriptor a name and description. Keep the archive below 50 MiB compressed and 100 MiB unpacked. Match the package, runtime and release versions. Keep the descriptor ID stable across versions. When GitHub publishes a SHA-256 digest for the asset, Lumen checks it before extracting.

## Install in Lumen

1. Open **Settings → Extensions → Extension library → Discover → Install from GitHub**.
2. Enter your repository URL, a release tag URL or the full release asset URL. For example, use `https://github.com/your-account/word-count/releases/download/v1.0.0/ragdoll-word-count.tar.gz` to test an exact archive.
3. Choose **Install directly**. Open **Installed** to finish configuration. Check that the tools work and any cards open. Test disabling and enabling, restarting Lumen and removing the extension. Use a separate profile for testing removal because it deletes extension storage.

This only installs on the current device. Anyone with a public release URL can test it, and the release stays out of Discover until a listing is accepted. Direct packages skip review. They can’t read files on the computer, but they can send what the user gives them to any public server. Only install packages you trust.

## Submit to the marketplace

1. Fork [Vokality/lumen-market-place](https://github.com/Vokality/lumen-market-place), clone your fork and create a branch.
2. With Bun 1.5.0, run these commands from the marketplace repository. Replace the example repository, version, filename, category, minimum compatible Lumen version and release notes.

   ```sh
   bun install --frozen-lockfile --ignore-scripts
   bun run submit your-account/word-count 1.0.0 ragdoll-word-count.tar.gz Productivity 0.1.12 "Count words in a passage."
   bun run check
   ```

3. Review `extensions/<id>/listing.json`. The submission command derives the name, description, capabilities and SHA-256 digest from the archive. Optionally include `icon.png` (128 KiB) and `preview.png` (1 MiB) in the same directory. The [submission guide](https://github.com/Vokality/lumen-market-place#submit-an-extension) lists allowed categories and image requirements. Set the minimum version to 0.1.18 or later if the extension provides `views` or `references`. Earlier versions of Lumen show the listing and ask the user to upgrade.
4. Commit your extension folder, push the branch and [open a PR against main](https://github.com/Vokality/lumen-market-place/compare). Explain who publishes the extension, how to test it, which data it reads or shares, and why it needs each capability. Include license and artwork permissions. Keep secrets and personal data out of the submission.

CI checks the changed archives without running them. Maintainers review the publisher and contents. After merge, GitHub Actions generates and signs the catalog. Once the [publication job](https://github.com/Vokality/lumen-market-place/actions/workflows/catalog.yml) succeeds, choose **Refresh catalog** in Discover. GitHub may cache the prior version briefly.

## Updates

Keep your ID and repository stable. Publish a higher version, test upgrading with saved data, regenerate the listing and open another PR. Marketplace installations only update to a reviewed version matching its signed digest. Direct installs check the latest GitHub release. Delisting stops marketplace distribution and updates without removing existing copies.

## Maintaining Lumen’s preinstalled extensions

The app ships the four required features and an offline snapshot of the eight optional Vokality packages. From the Ragdoll workspace, run `bun run build:runtime` and `bun run --filter lumen package:extensions` to generate standalone archives in `apps/chat/dist/marketplace`. Publish each changed asset under its matching version on Vokality/ragdoll. Submit the actual published assets through the marketplace workflow above.

To refresh the offline snapshot, copy the [signed catalog](https://raw.githubusercontent.com/Vokality/lumen-market-place/refs/heads/catalog/catalog-v2.json) and the corresponding eight public release archives into `apps/chat/assets/marketplace`. Keep the filenames from the listings. Run the migration and signature tests before shipping. Existing installs stay on their chosen versions until the user updates them. Previously removed packages stay removed.
