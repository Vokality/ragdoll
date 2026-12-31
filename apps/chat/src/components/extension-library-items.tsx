import { included } from "./extension-presentation";
import { createElement, useState, type RefObject } from "react";
import { getSlotIcon } from "@vokality/ragdoll-extensions/ui";
import type {
  ExtensionInfo,
  InstalledExtension,
  MarketplaceExtension,
  UpdateCheckResult,
} from "../../shared/extensions";
import type { CatalogEntry } from "../../shared/marketplace";
import type { useExtensionSettings } from "../hooks/use-extension-settings";
import { useTimedConfirm } from "../hooks/use-timed-confirm";
import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
type Settings = ReturnType<typeof useExtensionSettings>;
export type Controls = {
  extensions: Settings;
  onConfigure: (item: ExtensionInfo) => void;
};
export function Badge({ id, url }: { id: string; url?: string }) {
  const [broken, setBroken] = useState<string>();
  return (
    <span
      className="library-icon"
      data-symbol={included.get(id)?.[0]}
      aria-hidden="true"
    >
      {url && url !== broken ? (
        <img
          alt=""
          src={url}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(url)}
        />
      ) : (
        createElement(getSlotIcon(included.get(id)?.[0] ?? "grid"), {
          size: 29,
        })
      )}
    </span>
  );
}

const accessLabels: Record<
  CatalogEntry["requiredCapabilities"][number],
  string
> = {
  lifecycle: "When your computer wakes",
  appWindow: "Whether Lumen is in view",
  power: "Power and battery",
  connectivity: "Online status",
  dailyActivity: "Activity summaries",
  storage: "Saving data on this device",
  notifications: "Notifications",
  conversationEvents: "Adding updates to your chat",
  timers: "Timers",
  scheduler: "Scheduled tasks",
  ipc: "Messages within Lumen",
  logger: "Diagnostic logs",
  oauth: "Account sign-in",
  config: "Settings",
};
const featureLabels: Record<CatalogEntry["capabilities"][number], string> = {
  tools: "Actions for Lumen",
  slots: "Cards",
  services: "Features for other extensions",
  stateChannels: "Live updates for other extensions",
  views: "Results in chat",
  references: "@ mentions",
};
function Access({
  manifest,
}: {
  manifest: NonNullable<ExtensionInfo["manifest"]>;
}) {
  return (
    <dl className="library-access">
      <dt>Adds</dt>
      <dd>
        {manifest.capabilities.map((name) => featureLabels[name]).join(", ") ||
          "Nothing listed"}
      </dd>
      <dt>Needs</dt>
      <dd>
        {manifest.requiredCapabilities
          .map((name) => accessLabels[name])
          .join(", ") || "None"}
      </dd>
      <dt>Can also use</dt>
      <dd>
        {manifest.optionalCapabilities
          .map((name) => accessLabels[name])
          .join(", ") || "None"}
      </dd>
    </dl>
  );
}

function Manage({
  item,
  info,
  extensions,
  onConfigure,
}: Controls & { item?: InstalledExtension; info?: ExtensionInfo }) {
  const confirm = useTimedConfirm();
  const operation = item && extensions.pendingOperations.get(item.id);
  return (
    <div className="library-actions">
      {info?.activationFailed && !extensions.disabled.includes(info.id) && (
        <Button
          loading={extensions.pendingOperations.has(info.id)}
          onClick={() => void extensions.retry(info.id)}
        >
          Retry
        </Button>
      )}
      {info && (info.hasConfigSchema || info.hasOAuth) && (
        <Button disabled={!!operation} onClick={() => onConfigure(info)}>
          Configure
        </Button>
      )}
      {info &&
        (info.canDisable ? (
          <Switch
            disabled={!!operation}
            checked={!extensions.disabled.includes(info.id)}
            aria-label={info.name}
            onCheckedChange={() => void extensions.toggle(info.id)}
          />
        ) : (
          <span>Always on</span>
        ))}
      {item && (
        <Button
          variant={confirm.isArmed ? "danger" : "ghost"}
          disabled={!!operation}
          loading={operation === "uninstall"}
          loadingLabel="Removing…"
          aria-label={
            (confirm.isArmed ? "Confirm removal of " : "Remove ") + item.name
          }
          onClick={(event) => {
            if (confirm.press(event)) void extensions.uninstall(item.id);
          }}
        >
          {confirm.isArmed ? "Confirm removal" : "Remove"}
        </Button>
      )}
      {item && confirm.isArmed && (
        <small>
          This also deletes anything you saved in {item.name}. You can’t undo
          it.
        </small>
      )}
    </div>
  );
}

/** Only marketplace releases have a reviewed icon. */
const iconUrl = (item: InstalledExtension, entries: MarketplaceExtension[]) =>
  item.marketplaceDigest
    ? entries.find((entry) => entry.id === item.id)?.iconUrl
    : undefined;

function UpdateRow({
  item,
  icon,
  update,
  extensions,
}: {
  item: InstalledExtension;
  icon?: string;
  update?: UpdateCheckResult;
  extensions: Settings;
}) {
  const pending = extensions.pendingOperations.get(item.id);
  const status = extensions.isCheckingUpdates
    ? "Checking…"
    : !update || "error" in update
      ? ""
      : update.hasUpdate
        ? "Update available"
        : "Up to date";
  return (
    <div className="library-card">
      <div className="library-identity">
        <Badge id={item.id} url={icon} />
        <div>
          <strong>{item.name}</strong>
          <small>
            v{item.version}
            {status && ` · ${status}`}
          </small>
        </div>
      </div>
      {update && "error" in update && <p role="alert">{update.error}</p>}
      {update && !("error" in update) && update.hasUpdate && (
        <>
          <p>
            {update.listing?.releaseNotes ??
              "New GitHub release from " + item.repoUrl}
          </p>
          {update.listing && <Access manifest={update.listing} />}
          <Button
            disabled={!!pending}
            variant="primary"
            loading={pending === "update"}
            loadingLabel="Updating…"
            onClick={() =>
              void extensions.update(item.id, update.listing?.sha256)
            }
          >
            Update to {update.latestVersion}
          </Button>
        </>
      )}
    </div>
  );
}

function Preview({ url, name }: { url: string; name: string }) {
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  if (failed) return <p>Preview unavailable.</p>;
  return (
    <Button
      variant="plain"
      className="library-preview"
      aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}
    >
      {!ready && <span role="status">Loading preview…</span>}
      <img
        onLoad={() => setReady(true)}
        referrerPolicy="no-referrer"
        src={url}
        alt={name + " preview"}
        onError={() => setFailed(true)}
      />
      {ready && (expanded ? "Collapse preview" : "Enlarge preview")}
    </Button>
  );
}

export function ExtensionDetails({
  title,
  selection,
  ...controls
}: Controls & {
  title: RefObject<HTMLHeadingElement | null>;
  selection: ExtensionInfo | MarketplaceExtension;
}) {
  const selected = selection;
  const listing = "repository" in selected ? selected : undefined;
  const built = "packageName" in selected ? selected : undefined;
  const { extensions } = controls;
  const saved = extensions.installed.find((item) => item.id === selected.id);
  const info = extensions.available.find((item) => item.id === selected.id);
  return (
    <div className="library-detail">
      <h3 ref={title} tabIndex={-1}>
        <Badge id={selected.id} url={listing?.iconUrl} />
        {selected.name}
      </h3>
      <small>
        {listing
          ? listing.repository + " · v" + listing.version
          : "Included with Lumen · Vokality"}
      </small>
      <p>{selected.description}</p>
      {saved && (
        <>
          <div className="library-installed">
            <strong>
              {saved.marketplaceDigest ? "Installed" : "Installed from GitHub"}{" "}
              · v{saved.version}
            </strong>
            <Manage {...controls} item={saved} info={info} />
          </div>
          {!saved.marketplaceDigest && (
            <p>Your copy and its updates come from {saved.repoUrl}.</p>
          )}
        </>
      )}
      <div className="library-summary">
        {listing?.previewUrl && (
          <Preview url={listing.previewUrl} name={listing.name} />
        )}
        <div>
          {included.has(selected.id) && (
            <p className="library-notice">
              Try asking “{included.get(selected.id)?.[2]}”
            </p>
          )}
          {listing && (
            <p>
              <strong>What’s new</strong> · {listing.releaseNotes}
            </p>
          )}
        </div>
      </div>
      {built && (
        <>
          {built.manifest && <Access manifest={built.manifest} />}
          <Manage info={built} {...controls} />
        </>
      )}
      {listing && (
        <>
          <Access manifest={listing} />
          <p>
            Requires Lumen {listing.minLumenVersion} or later. Extensions can’t
            read files on this computer, but they can send what you share with
            them to any public server.
          </p>
          {!saved && (
            <Button
              variant="primary"
              disabled={
                !listing.compatible ||
                extensions.overviewLoad.status !== "ready"
              }
              loading={extensions.isInstalling}
              loadingLabel="Installing…"
              onClick={() =>
                void extensions.install({
                  id: listing.id,
                  sha256: listing.sha256,
                })
              }
            >
              {listing.compatible
                ? "Install " + listing.name
                : "Update Lumen to install"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export function ExtensionManagement({
  tab,
  entries,
  ...controls
}: Controls & {
  tab: "Installed" | "Updates";
  entries: MarketplaceExtension[];
}) {
  const { extensions } = controls;
  const { installed, builtIn: official, available, updates } = extensions;
  const infoFor = (id: string) => available.find((i) => i.id === id);
  return (
    <>
      {tab === "Installed" && (
        <>
          <section>
            <h3>Installed extensions</h3>
            {!installed.length && (
              <p>You haven’t installed any extensions yet.</p>
            )}
            {installed.map((item) => (
              <div className="library-card" key={item.id}>
                <div className="library-identity">
                  <Badge id={item.id} url={iconUrl(item, entries)} />
                  <div>
                    <strong>{item.name}</strong>
                    <small>
                      {item.marketplaceDigest
                        ? "Extension library"
                        : "Installed from GitHub"}{" "}
                      · v{item.version}
                    </small>
                  </div>
                </div>
                <p>{item.description}</p>
                <small>{item.repoUrl}</small>
                <Manage {...controls} item={item} info={infoFor(item.id)} />
              </div>
            ))}
          </section>
          <section>
            <h3>Included with Lumen</h3>
            {official.map((item) => (
              <div className="library-card" key={item.id}>
                <div className="library-identity">
                  <Badge id={item.id} />
                  <strong>{item.name}</strong>
                  <Manage info={item} {...controls} />
                </div>
              </div>
            ))}
          </section>
        </>
      )}
      {tab === "Updates" && (
        <>
          <h3>Extension updates</h3>
          {!installed.length ? (
            <p>
              Built-in extensions update with Lumen. You haven’t added any other
              extensions yet.
            </p>
          ) : (
            <>
              <Button
                className="library-check"
                disabled={!!extensions.pendingOperations.size}
                loading={extensions.isCheckingUpdates}
                loadingLabel="Checking…"
                onClick={() => void extensions.checkUpdates()}
              >
                Check for updates
              </Button>
              {installed.map((item) => (
                <UpdateRow
                  key={item.id}
                  extensions={extensions}
                  item={item}
                  icon={iconUrl(item, entries)}
                  update={updates.find((e) => e.extensionId === item.id)}
                />
              ))}
            </>
          )}
        </>
      )}
    </>
  );
}
