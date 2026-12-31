import { Notice } from "./ui/notice";
import { included } from "./extension-presentation";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import type {
  ExtensionInfo,
  MarketplaceExtension,
} from "../../shared/extensions";
import { categories } from "../../shared/marketplace";
import type { ExtensionManagementService } from "../application/extension-management-service";
import {
  Badge,
  ExtensionDetails,
  ExtensionManagement,
  type Controls,
} from "./extension-library-items";
import { Button } from "./ui/button";
import { Icon } from "./ui/icons";
import { TextInput } from "./ui/input";
import { Disclosure } from "./ui/disclosure";
import { Field } from "./ui/field";
import { SegmentedControl } from "./ui/segmented-control";
import { Select } from "./ui/select";
import "./extension-library.css";
type Settings = Controls["extensions"];
const tabs = ["Discover", "Installed", "Updates"] as const;
type Tab = (typeof tabs)[number];
type Props = Controls & {
  service: ExtensionManagementService;
  detail?: string;
  select: (id?: string) => void;
};
type Tile = Pick<ExtensionInfo, "id" | "name" | "description">;
function Developers({
  service,
  extensions,
  installed,
}: {
  service: ExtensionManagementService;
  extensions: Settings;
  installed: () => void;
}) {
  const [linkFailed, setLinkFailed] = useState(false);
  const showGuide = async () => {
    try {
      setLinkFailed(!(await service.openSubmissions()).success);
    } catch {
      setLinkFailed(true);
    }
  };
  return (
    <div className="library-developer">
      <Disclosure summary="Install from GitHub">
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (await extensions.install()) installed();
          }}
        >
          <p>
            Add an extension from its public GitHub page. Extensions added this
            way, and their updates, skip our review. Only install code you
            trust.
          </p>
          <Field label="GitHub page or release address" required>
            {(control) => (
              <TextInput
                {...control}
                type="url"
                required
                placeholder="https://github.com/owner/repo"
                autoComplete="off"
                value={extensions.installUrl}
                onChange={(event) =>
                  extensions.setInstallUrl(event.target.value)
                }
              />
            )}
          </Field>
          <Button
            type="submit"
            loading={extensions.isInstalling}
            loadingLabel="Installing…"
            disabled={!extensions.installUrl.trim()}
          >
            Install
          </Button>
        </form>
      </Disclosure>
      <Button variant="ghost" onClick={() => void showGuide()}>
        Submit an extension <Icon name="external" size={14} />
      </Button>
      {linkFailed && (
        <p role="alert">
          Open github.com/Vokality/lumen-market-place for submission
          instructions.
        </p>
      )}
    </div>
  );
}

export function ExtensionLibrary({
  service,
  extensions,
  detail,
  select,
  onConfigure,
}: Props) {
  const [tab, setTab] = useState<Tab>("Discover");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [entries, setEntries] = useState<MarketplaceExtension[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const reload = () => {
    setState("loading");
    setAttempt((n) => n + 1);
  };
  const title = useRef<HTMLHeadingElement>(null);
  const last = useRef<HTMLButtonElement | null>(null);
  const controls = { extensions, onConfigure };
  useEffect(() => {
    let current = true;
    void service.marketplace().then(
      (result) => {
        if (current) {
          setEntries(result);
          setState("ready");
        }
      },
      () => {
        if (current) setState("error");
      },
    );
    return () => {
      current = false;
    };
  }, [service, attempt]);
  useLayoutEffect(() => {
    if (detail) {
      title.current?.focus();
      title.current?.scrollIntoView({ block: "start" });
    } else {
      last.current?.focus();
      last.current = null;
    }
  }, [detail]);
  const { installed, builtIn: official, notice } = extensions;
  const local = (id: string) => installed.find((i) => i.id === id);
  const built = official.find((item) => item.id === detail);
  const listing = entries.find((item) => item.id === detail);
  const selected = built ?? listing;

  const matches = (item: Tile, group?: string, publisher = "Vokality") =>
    (!category || category === group) &&
    [item.name, item.id, item.description, publisher]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const community = entries.filter((item) =>
    matches(item, item.category, item.repository),
  );
  const bundled = official.filter((item) =>
    matches(item, included.get(item.id)?.[1]),
  );
  const changeTab = (next: Tab) => {
    extensions.clearNotice();
    setTab(next);
    if (
      next === "Updates" &&
      installed.length &&
      !extensions.isCheckingUpdates &&
      !extensions.pendingOperations.size
    )
      void extensions.checkUpdates();
  };
  const row = (item: Tile, byline: string, iconUrl?: string) => (
    <Button
      variant="plain"
      className="library-row"
      key={item.id}
      onClick={(event) => {
        last.current = event.currentTarget;
        extensions.clearNotice();
        select(item.id);
      }}
    >
      <Badge id={item.id} url={iconUrl} />
      <span>
        <strong>{item.name}</strong>
        <small>{byline}</small>
        {item.description}
      </span>
      <Icon name="next" size={16} />
    </Button>
  );
  const installationStatus = (id: string) => {
    const saved = local(id);
    if (!saved) return "";
    if (!saved.marketplaceDigest) return " · From GitHub";
    return extensions.disabled.includes(id) ? " · Off" : " · Installed";
  };
  const groups = (items: MarketplaceExtension[], label: string) =>
    items.length > 0 && (
      <section>
        <h3>{label}</h3>
        {items.map((item) =>
          row(
            item,
            item.repository.split("/")[0] +
              " · " +
              item.category +
              installationStatus(item.id),
            item.iconUrl,
          ),
        )}
      </section>
    );
  return (
    <section
      className="extension-library"
      data-density="compact"
      aria-label="Extension library"
    >
      {notice && selected && (
        <Notice message={notice.text} tone={notice.tone} />
      )}
      {selected && (
        <ExtensionDetails title={title} selection={selected} {...controls} />
      )}
      <div hidden={!!selected}>
        <SegmentedControl
          label="Library view"
          options={tabs}
          value={tab}
          onValueChange={changeTab}
        />
        {notice && <Notice message={notice.text} tone={notice.tone} />}
        {tab === "Discover" && (
          <>
            <div className="library-search">
              <TextInput
                aria-label="Search extensions"
                type="search"
                placeholder="Search…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <Select
                aria-label="Category"
                value={category}
                onValueChange={setCategory}
                options={[
                  { value: "", label: "All categories" },
                  ...categories.map((value) => ({ value, label: value })),
                ]}
              />
            </div>
            <Developers
              service={service}
              extensions={extensions}
              installed={() => setTab("Installed")}
            />
            {state === "loading" && <p role="status">Loading extensions…</p>}
            {state === "error" && (
              <Notice
                tone="error"
                message="Couldn’t load the extension library. Your installed extensions haven’t changed."
                action={<Button onClick={reload}>Try again</Button>}
              />
            )}
            {state === "ready" && !entries.length && !query && !category && (
              <p className="library-caption">No extensions to add yet.</p>
            )}
            {state !== "loading" &&
              !community.length &&
              !bundled.length &&
              (query || category) && (
                <p role="status">
                  No matches.{" "}
                  <Button
                    onClick={() => {
                      setQuery("");
                      setCategory("");
                    }}
                  >
                    Clear filters
                  </Button>
                </p>
              )}
            {groups(
              community.filter((item) => item.featured),
              "Featured",
            )}
            {groups(
              community.filter((item) => !item.featured),
              "More extensions",
            )}
            {bundled.length > 0 && (
              <section>
                <h3>Included with Lumen</h3>
                {bundled.map((item) =>
                  row(item, included.get(item.id)?.[1] ?? "Included"),
                )}
              </section>
            )}
            <Button
              variant="ghost"
              disabled={state === "loading"}
              onClick={reload}
            >
              <Icon name="retry" size={16} /> Refresh list
            </Button>
          </>
        )}
        {tab !== "Discover" && (
          <ExtensionManagement tab={tab} entries={entries} {...controls} />
        )}
      </div>
    </section>
  );
}
