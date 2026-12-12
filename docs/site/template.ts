import { characters, home, navigation, site } from "./config";
import type { Page } from "./site-data";

const escape = Bun.escapeHTML;
const href = (path: string) => `${site.base}${path}`;
const download = `${site.repository}/releases/latest`;
const allLinks = navigation.flatMap((group) => group.items);
type Guide = (typeof allLinks)[number];

function guideLinks(path: string) {
  return navigation
    .map(
      (group) => `<section><h2>${escape(group.title)}</h2>
    ${group.items.map((link) => `<a href="${href(link.path)}"${path === link.path ? ' aria-current="page"' : ""}>${escape(link.title)}</a>`).join("")}</section>`,
    )
    .join("");
}

function header(path: string) {
  return `<header class="header">
    <a class="brand" href="${href("")}" aria-label="Lumen documentation home">
      <img src="${href("vokality-wordmark.png")}" alt="Vokality" width="104">
      <span><img src="${href("lumen.png")}" alt="" width="32" height="32">Lumen</span>
    </a>
    <nav aria-label="Main navigation">
      <a href="${href("getting-started.html")}">Get started</a>
      <a href="${href("using-lumen.html")}">Use Lumen</a>
      <a href="${href("mcp/")}">MCP</a>
      <a href="${href("extensions/")}">Extensions</a>
      <a href="${site.repository}">GitHub ↗</a>
    </nav>
    <button class="search-button" data-open-search hidden>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" stroke="currentColor" stroke-width="1.8" fill="none"><circle cx="8.5" cy="8.5" r="6.2"/><path d="m13 13 5 5"/></svg>
      Search <kbd>Ctrl K</kbd>
    </button>
    <details class="mobile-menu"><summary>Menu</summary>
      <nav aria-label="Documentation">${guideLinks(path)}
        <a href="${download}">Download Lumen</a><a href="${site.repository}">GitHub ↗</a>
      </nav>
    </details>
  </header>`;
}

function landing(page: Page) {
  const choices = characters
    .map(
      ({ name, id }, index) => `<label>
    <input type="radio" name="character" value="${href(`screenshots/lumen-chat${index ? `-${id}` : ""}.png`)}"${index ? "" : " checked"}>
    <img src="${href(`characters/${id}.png`)}" width="68" height="56" alt="">${name}
  </label>`,
    )
    .join("");
  return `<section class="hero"><div class="container">
    <div><h1>${site.title}</h1><p class="tagline">${home.tagline}</p>
      <div class="actions"><a class="button primary" href="${download}">Download Lumen</a>
        <a class="button" href="${href("getting-started.html")}">Installation guide</a></div>
      <p class="requirements">macOS, Windows and Linux · Chat requires an OpenAI or xAI API key</p>
      <fieldset class="cast" hidden><legend>Preview a character</legend>${choices}</fieldset>
    </div>
    <img class="preview" width="450" height="720" fetchpriority="high" src="${href("screenshots/lumen-chat.png")}" alt="Lumen suggests a winter picnic in Paris and offers to make a packing list.">
  </div></section>
  <section class="features container" aria-label="Documentation guides">
    ${home.features.map((feature) => `<a class="feature" href="${href(feature.path)}"><h2>${feature.title}</h2><p>${feature.details}</p><span class="feature-link">${feature.label} →</span></a>`).join("")}
  </section>
  <div class="home-content container"><article class="article">${page.html}</article></div>`;
}

function adjacent(link: Guide | undefined, label: string) {
  return link
    ? `<a href="${href(link.path)}"><small>${label}</small>${link.title}</a>`
    : "";
}

function guide(page: Page) {
  const index = allLinks.findIndex((link) => link.path === page.path);
  const links = page.headings
    .map(
      (heading) =>
        `<a class="level-${heading.level}" href="#${escape(heading.id)}">${escape(heading.title)}</a>`,
    )
    .join("");
  const updated = page.updated
    ? `<time datetime="${page.updated}">Updated ${new Date(page.updated).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" })}</time>`
    : "";
  return `<div class="docs-layout">
    <nav class="sidebar" aria-label="Documentation">${guideLinks(page.path)}
      <a class="get-app" href="${download}">Download Lumen ↗</a>
    </nav>
    <article class="article" id="guide" tabindex="-1">
      <details class="contents"><summary>On this page</summary>${links}</details>
      ${page.html}
      <footer class="article-footer">
        <div>${updated}<a href="${site.repository}/edit/main/docs/site/${page.source}">Edit on GitHub ↗</a></div>
        <nav class="pager" aria-label="Adjacent pages">${adjacent(allLinks[index - 1], "← Previous")}${adjacent(allLinks[index + 1], "Next →")}</nav>
      </footer>
    </article>
    <aside class="outline"><nav aria-label="On this page"><h2>On this page</h2>${links}</nav></aside>
  </div>`;
}

function searchDialog(pages: Page[]) {
  const results = allLinks
    .map((link) => {
      const page = pages.find((candidate) => candidate.path === link.path);
      if (!page) throw new Error(`Missing guide ${link.path}`);
      const title = page.path ? page.title : "Lumen and its characters";
      const description = page.path ? page.description : site.description;
      return `<li data-search="${escape(`${title} ${description} ${page.text}`.toLowerCase())}">
      <a href="${href(page.path)}"><strong>${escape(title)}</strong><span>${escape(description)}</span></a>
      ${page.headings.map((h) => `<a hidden class="section-result" href="${href(page.path)}#${escape(h.id)}">${escape(h.title)}</a>`).join("")}
    </li>`;
    })
    .join("");
  return `<dialog id="search-dialog" aria-labelledby="search-title">
    <div class="search-header"><h2 id="search-title">Search documentation</h2><button data-close-search aria-label="Close search">✕</button></div>
    <input id="search-query" aria-label="Search pages and sections" type="search" placeholder="Try garden, MCP or OAuth" autocomplete="off">
    <p id="search-status" role="status"></p><ul class="search-results">${results}</ul>
  </dialog>`;
}

export function renderPage(page: Page, pages: Page[]): string {
  const isHome = page.path === "";
  const title = escape(
    isHome ? "Lumen desktop assistant" : `${page.title} | ${site.title}`,
  );
  const description = escape(isHome ? site.description : page.description);
  return `<!doctype html>
<html lang="en-US"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
<meta property="og:image" content="${site.origin}${href("lumen-social.png")}"><meta property="og:image:alt" content="Lumen and its five animated characters">
<meta name="twitter:card" content="summary_large_image">
<meta name="description" content="${description}"><meta name="theme-color" content="#0d0d0c">
<link rel="icon" href="${href("lumen.png")}"><link rel="canonical" href="${site.origin}${href(page.path)}">
<link rel="stylesheet" href="${href("theme.css")}"><script type="module" src="${href("client.js")}"></script></head>
<body><a class="skip-link" href="${isHome ? "#main" : "#guide"}">Skip to content</a>
${header(page.path)}
<main id="main" tabindex="-1">${isHome ? landing(page) : guide(page)}</main>
<footer class="site-footer"><span>${site.footer}</span><a href="${site.repository}">GitHub ↗</a><a href="${download}">Releases ↗</a><a href="#main">Back to top ↑</a></footer>
${searchDialog(pages)}
</body></html>`;
}
