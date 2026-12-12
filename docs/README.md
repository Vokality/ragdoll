# Lumen documentation

The public documentation lives in `docs/site` and is built with Bun’s native Markdown parser and bundler. The other Markdown files in this directory describe internal architecture contracts.

From the repository root:

```bash
bun install --frozen-lockfile
bun run docs:dev
bun run docs:build
bun run docs:preview
```

Development and preview serve `http://localhost:4174/ragdoll/`. Development rebuilds and reloads when Markdown or assets change. Its output is isolated in `docs/site/.dev`.

The site uses `/ragdoll/` as its base path for `https://vokality.github.io/ragdoll/`. The production output is `docs/site/dist`; do not commit generated output.

The Documentation workflow builds pull requests and deploys changes on `main` to GitHub Pages. In repository Settings → Pages, the source must be **GitHub Actions**. A manual workflow dispatch on `main` can also deploy. No custom domain is configured.

Keep guides grounded in current behavior. Run `bun run docs:build` to check internal links and inspect the production preview at desktop and mobile widths before publishing navigation or theme changes.

## Vokality theme

The documentation theme follows `vokality-website/app/globals.css`, `app/fonts.ts`, and `app/page.module.css`: warm charcoal, orange accents, square controls, IBM Plex Sans body text, and Manrope headings. The site uses a fixed dark appearance to match that site.

The Latin variable font assets and Vokality wordmark are hosted under `docs/site/public`; font licenses are included beside the WOFF2 files. No runtime requests to Google Fonts are needed. The theme lives in `docs/site/theme.css`. Navigation and home-page content live in `docs/site/config.ts`. The build validates internal pages, assets, and heading links.

## Updating the app previews

The homepage character selector uses the order and IDs in `docs/site/config.ts`. Keep each portrait in `public/characters/` and the matching chat screenshot in `public/screenshots/`. Pixel uses `lumen-chat.png` as the default. The other characters use `lumen-chat-<id>.png`. Capture the same conversation at 450 × 720 CSS pixels with a 2× display scale. Use sample data in an isolated profile and keep provider keys and personal information out of screenshots.

Link to a screenshot from Markdown using a relative path such as `./public/screenshots/lumen-setup.png`. GitHub renders the file directly. The build maps the asset to the published site root and checks the links, including character choices and the social preview. The site icon is a copy of `apps/chat/assets/icons/linux/128x128.png`.

After changing shared components, check the menu, search, section links, clipboard feedback and character switching in the production preview. Search works with Cmd/Ctrl+K. Arrow keys move through results and Escape returns to the page.
