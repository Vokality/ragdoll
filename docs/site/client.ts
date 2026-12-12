function setupSearch(dialog: HTMLDialogElement, open: HTMLButtonElement) {
  const query = dialog.querySelector<HTMLInputElement>("#search-query");
  const status = dialog.querySelector<HTMLElement>("#search-status");
  const results = dialog.querySelector<HTMLElement>(".search-results");
  if (!query || !status || !results) return;
  const pages = [...results.querySelectorAll<HTMLElement>("[data-search]")];
  const shortcut = open.querySelector("kbd");
  if (shortcut && /Mac|iPhone|iPad/.test(navigator.platform))
    shortcut.textContent = "⌘ K";
  open.hidden = false;

  const search = () => {
    const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text: string) =>
      words.every((word) => text.includes(word));
    const direct: HTMLElement[] = [];
    const others: HTMLElement[] = [];
    for (const page of pages) {
      page.hidden = !matches(page.dataset.search ?? "");
      if (page.hidden) continue;
      let directMatch = matches(
        page.querySelector("strong")?.textContent.toLowerCase() ?? "",
      );
      for (const link of page.querySelectorAll<HTMLElement>(
        ".section-result",
      )) {
        link.hidden = !words.length || !matches(link.textContent.toLowerCase());
        if (!link.hidden) directMatch = true;
      }
      (directMatch ? direct : others).push(page);
    }
    results.append(...direct, ...others);
    const count = direct.length + others.length;
    results.scrollTop = 0;
    status.textContent = count
      ? `${count} ${count === 1 ? "page" : "pages"} found`
      : "No pages found. Try a shorter search or another term.";
  };
  const show = () => {
    dialog.showModal();
    query.focus();
    query.select();
    search();
  };
  open.addEventListener("click", show);
  dialog
    .querySelector("[data-close-search]")
    ?.addEventListener("click", () => dialog.close());
  query.addEventListener("input", search);
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else show();
    }
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey)
      return;
    const links = [
      ...results.querySelectorAll<HTMLAnchorElement>(
        "li:not([hidden]) a:not([hidden])",
      ),
    ];
    if (event.key === "Enter" && event.target === query) {
      const first = links[0];
      const section = first?.parentElement?.querySelector<HTMLAnchorElement>(
        ".section-result:not([hidden])",
      );
      (section ?? first)?.click();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const current = links.findIndex((link) => link === document.activeElement);
    const next = current + (event.key === "ArrowDown" ? 1 : -1);
    (links[next] ?? query).focus();
  });
  results.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a"))
      dialog.close();
  });
}

function setupPreview(group: HTMLFieldSetElement, preview: HTMLImageElement) {
  const update = () => {
    const choice = group.querySelector<HTMLInputElement>("input:checked");
    if (!choice) return;
    preview.src = choice.value;
    preview.alt = `${choice.labels?.[0]?.textContent.trim()} suggests a winter picnic in Paris and offers to make a packing list.`;
  };
  group.addEventListener("change", update);
  window.addEventListener("pageshow", update);
  group.hidden = false;
}

function setupMenu(menu: HTMLDetailsElement) {
  document.addEventListener("keydown", (event) => {
    if (menu.open && event.key === "Escape") {
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
  });
  const dismiss = (event: Event) => {
    if (
      menu.open &&
      event.target instanceof Node &&
      !menu.contains(event.target)
    )
      menu.open = false;
  };
  document.addEventListener("focusin", dismiss);
  document.addEventListener("click", dismiss);
  menu.querySelector("nav")?.addEventListener("click", () => {
    menu.open = false;
  });
}

function setupOutline() {
  const sections = [
    ...document.querySelectorAll<HTMLElement>("#guide :is(h2,h3)[id]"),
  ];
  const links = document.querySelectorAll<HTMLAnchorElement>(".outline a");
  if (!sections.length) return;
  let current: HTMLAnchorElement | undefined;
  const update = () => {
    const index = sections.findIndex(
      (heading) => heading.getBoundingClientRect().top > 110,
    );
    const active =
      links[index < 0 ? sections.length - 1 : Math.max(0, index - 1)];
    if (active === current) return;
    current?.removeAttribute("aria-current");
    active?.setAttribute("aria-current", "location");
    current = active;
  };
  document.addEventListener("scroll", update, { passive: true });
  update();
  document.querySelector(".contents")?.addEventListener("click", (event) => {
    if (event.target instanceof HTMLAnchorElement)
      event.target.closest("details")?.removeAttribute("open");
  });
}

function enhanceCode(block: HTMLPreElement) {
  const code = block.querySelector("code");
  if (!code || !navigator.clipboard) return;
  const bar = document.createElement("div");
  bar.className = "code-bar";
  bar.textContent = code.className.replace("language-", "") || "Code";
  const copy = document.createElement("button");
  copy.textContent = "Copy";
  copy.setAttribute("aria-live", "polite");
  let reset: number | undefined;
  copy.addEventListener("click", async () => {
    window.clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(code.textContent);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select text to copy";
    }
    reset = window.setTimeout(() => {
      copy.textContent = "Copy";
    }, 2200);
  });
  bar.append(copy);
  block.before(bar);
  block.tabIndex = 0;
}

const dialog = document.querySelector<HTMLDialogElement>("#search-dialog");
const open = document.querySelector<HTMLButtonElement>("[data-open-search]");
if (dialog && open) setupSearch(dialog, open);
const menu = document.querySelector<HTMLDetailsElement>(".mobile-menu");
if (menu) setupMenu(menu);
const group = document.querySelector<HTMLFieldSetElement>(".cast");
const preview = document.querySelector<HTMLImageElement>(".preview");
if (group && preview) setupPreview(group, preview);
setupOutline();
document.querySelectorAll<HTMLPreElement>(".article pre").forEach(enhanceCode);

export {};
