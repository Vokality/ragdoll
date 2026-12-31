import type { ExtensionInfo } from "../../shared/extensions";
import { availableAppUpdate, type AppUpdate } from "../../shared/app-update";
import { AppUpdateSection } from "./app-update-section";
import {
  AppearanceSettings,
  type AppearanceSettingsProps,
} from "./appearance-settings";
import { Icon } from "./ui/icons";
import { Button } from "./ui/button";
import { Notice } from "./ui/notice";
import { ExtensionLibrary } from "./extension-library";
import { Switch } from "./ui/switch";
import { ProfileSection } from "./profile-section";
import type { ExperienceService } from "../application/experience-service";
import {
  ConnectionsSection,
  type ConnectionsNavigation,
} from "./connections-section";
import { ScheduledSection } from "./scheduled-section";
import type { ScheduledActionService } from "../application/scheduled-action-service";
import type { ConnectionManagementService } from "../application/connection-management-service";
import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { ExtensionConfigModal } from "./extension-config-modal";
import { useTimedConfirm } from "../hooks/use-timed-confirm";
import type { ExtensionManagementService } from "../application/extension-management-service";
import { useExtensionSettings } from "../hooks/use-extension-settings";
import { ModalShell } from "./modal-shell";

import "./settings-modal.css";

type ExtensionSettings = ReturnType<typeof useExtensionSettings>;

interface SettingsModalProps extends AppearanceSettingsProps {
  appUpdate: AppUpdate | null;
  experience: ExperienceService;
  isOpen: boolean;
  onClose: () => void;
  onClearConversation: () => Promise<boolean>;
  onConfigureProvider: () => void;
  service: ExtensionManagementService;
  connections: ConnectionManagementService;
  scheduled: ScheduledActionService;
}

type SettingsPage =
  | "home"
  | "profile"
  | "scheduled"
  | "appearance"
  | "connections"
  | "extensions"
  | "features"
  | "integrations"
  | "library"
  | "provider"
  | "data";
const SETTINGS_PAGES: Record<
  SettingsPage,
  { title: string; description: string; parent: SettingsPage }
> = {
  home: { title: "Settings", description: "", parent: "home" },
  profile: {
    title: "About you",
    description: "Memory and check-ins",
    parent: "home",
  },
  scheduled: {
    title: "Scheduled",
    description: "What Lumen will do later",
    parent: "home",
  },
  appearance: {
    title: "Appearance",
    description: "Character and theme",
    parent: "home",
  },
  connections: {
    title: "Connections",
    description: "Browse MCP services and manage access",
    parent: "home",
  },
  extensions: {
    title: "Extensions",
    description: "Features, integrations and library",
    parent: "home",
  },
  features: {
    title: "Features",
    description: "Choose which extensions are active",
    parent: "extensions",
  },
  integrations: {
    title: "Integrations",
    description: "Configure extension accounts and settings",
    parent: "extensions",
  },
  library: {
    title: "Extension library",
    description: "Discover, install and update extensions",
    parent: "extensions",
  },
  provider: {
    title: "AI provider",
    description: "Provider and API keys",
    parent: "home",
  },
  data: {
    title: "Chat data",
    description: "Clear your conversation",
    parent: "home",
  },
};
type MenuPage = Exclude<SettingsPage, "home">;
const ROOT_PAGES: MenuPage[] = [
  "profile",
  "scheduled",
  "appearance",
  "connections",
  "extensions",
  "provider",
  "data",
];
const EXTENSION_PAGES: readonly MenuPage[] = [
  "features",
  "integrations",
  "library",
];

export function SettingsModal(props: SettingsModalProps) {
  return props.isOpen ? <SettingsContent {...props} /> : null;
}

function SettingsContent({
  appUpdate,
  experience,
  onClose,
  currentTheme,
  currentVariant,
  onThemeChange,
  onVariantChange,
  onClearConversation,
  onConfigureProvider,
  service,
  connections,
  scheduled,
}: SettingsModalProps) {
  const [detail, setDetail] = useState<string>();
  const [page, setPage] = useState<SettingsPage>("home");
  // Show the reason for the badge immediately. Keep the button in place
  // when a manual check finishes while Settings is open.
  const [updateFirst] = useState(() => availableAppUpdate(appUpdate) !== null);
  const [visited, setVisited] = useState<SettingsPage[]>(["home"]);
  const [configModalExtension, setConfigModalExtension] =
    useState<ExtensionInfo | null>(null);
  const extensions = useExtensionSettings(service, true);
  const contentRef = useRef<HTMLDivElement>(null);
  const returnPage = useRef<SettingsPage | null>(null);
  const connectionsNavigation = useRef<ConnectionsNavigation>(null);
  const navigate = (next: SettingsPage) => {
    setVisited((previous) =>
      previous.includes(next) ? previous : [...previous, next],
    );
    setPage(next);
  };
  const back = () => {
    if (page === "library" && detail) {
      setDetail(undefined);
      return;
    }
    if (page === "connections" && connectionsNavigation.current?.back()) return;
    returnPage.current = page;
    navigate(SETTINGS_PAGES[page].parent);
  };
  useLayoutEffect(() => {
    const content = contentRef.current;
    content?.parentElement?.scrollTo(0, 0);
    if (returnPage.current) {
      content
        ?.querySelector<HTMLButtonElement>(
          `button[data-settings-page="${returnPage.current}"]`,
        )
        ?.focus();
      returnPage.current = null;
    }
  }, [page]);
  const isExtensionPage = page !== "home" && EXTENSION_PAGES.includes(page);
  const menu = (pages: readonly MenuPage[]) => (
    <nav className="settings-menu" aria-label={SETTINGS_PAGES[page].title}>
      {pages.map((next) => (
        <Button
          variant="plain"
          className="settings-menu-row"
          data-settings-page={next}
          key={next}
          onClick={() => navigate(next)}
        >
          <span className="settings-symbol">
            <Icon name={next} size={23} />
          </span>
          <span className="settings-label">
            <strong>{SETTINGS_PAGES[next].title}</strong>
            <small>{SETTINGS_PAGES[next].description}</small>
          </span>
          <Icon name="next" size={16} />
        </Button>
      ))}
    </nav>
  );
  const renderPage = (item: SettingsPage) => {
    switch (item) {
      case "home": {
        const update = appUpdate && (
          <AppUpdateSection update={appUpdate} service={experience} />
        );
        return (
          <>
            {updateFirst && update}
            {menu(ROOT_PAGES)}
            {!updateFirst && update}
          </>
        );
      }
      case "extensions":
        return menu(EXTENSION_PAGES);
      case "profile":
        return <ProfileSection service={experience} />;
      case "scheduled":
        return <ScheduledSection service={scheduled} />;
      case "connections":
        return (
          <ConnectionsSection
            ref={connectionsNavigation}
            service={connections}
          />
        );
      case "appearance":
        return page === item ? (
          <AppearanceSettings
            currentTheme={currentTheme}
            currentVariant={currentVariant}
            onThemeChange={onThemeChange}
            onVariantChange={onVariantChange}
          />
        ) : null;
      case "features":
        return <FeatureTogglesSection extensions={extensions} />;
      case "integrations":
        return (
          <IntegrationsSection
            extensions={extensions}
            onConfigure={setConfigModalExtension}
            onBrowse={() => navigate("library")}
          />
        );
      case "library":
        return (
          <ExtensionLibrary
            service={service}
            detail={detail}
            select={setDetail}
            extensions={extensions}
            onConfigure={setConfigModalExtension}
          />
        );
      case "provider":
        return <ProviderSection onConfigureProvider={onConfigureProvider} />;
      case "data":
        return <DataSection onClearConversation={onClearConversation} />;
    }
  };
  return (
    <>
      <ModalShell
        title={SETTINGS_PAGES[page].title}
        maxWidth={400}
        onClose={onClose}
        onBack={page === "home" ? undefined : back}
        closeLabel="Close Settings"
      >
        <div ref={contentRef} className="settings-pages">
          {isExtensionPage && extensions.overviewLoad.status === "loading" && (
            <p className="settings-feedback" role="status">
              Loading extensions…
            </p>
          )}
          {isExtensionPage && extensions.overviewLoad.status === "error" && (
            <Notice
              tone="error"
              message={extensions.overviewLoad.message}
              action={
                <Button onClick={() => void extensions.refresh()}>
                  Try again
                </Button>
              }
            />
          )}
          {page === "features" && extensions.notice && (
            <Notice
              tone={extensions.notice.tone}
              message={extensions.notice.text}
            />
          )}

          {visited.map((item) => (
            <div key={item} hidden={page !== item}>
              {renderPage(item)}
            </div>
          ))}
        </div>
      </ModalShell>
      {configModalExtension && (
        <ExtensionConfigModal
          service={service}
          isOpen={true}
          onClose={onClose}
          onBack={() => setConfigModalExtension(null)}
          extensionId={configModalExtension.id}
          extensionName={configModalExtension.name}
          hasOAuth={configModalExtension.hasOAuth}
          hasConfig={configModalExtension.hasConfigSchema}
          onConfigured={() => {
            void extensions.refresh();
          }}
        />
      )}
    </>
  );
}

function ProviderSection({
  onConfigureProvider,
}: {
  onConfigureProvider: () => void;
}) {
  return (
    <section className="settings-section">
      <p className="settings-description">
        Choose your model provider and manage its API key. Keys are encrypted on
        this device.
      </p>
      <Button variant="primary" onClick={onConfigureProvider}>
        Change provider or key
      </Button>
    </section>
  );
}

function FeatureTogglesSection({
  extensions,
}: {
  extensions: ExtensionSettings;
}) {
  if (extensions.builtIn.length === 0)
    return extensions.overviewLoad.status === "ready" ? (
      <p className="settings-description">No built-in features available.</p>
    ) : null;

  const disabled = new Set(extensions.disabled);

  return (
    <section className="settings-section">
      <div style={styles.extensionList}>
        {extensions.available.map((extension) => {
          const isDisabled = disabled.has(extension.id);
          const canToggle = extension.canDisable;
          const failed = extension.activationFailed && !isDisabled;
          const retrying = extensions.pendingOperations.has(extension.id);
          return (
            <div key={extension.id} style={styles.extensionRow}>
              <div style={styles.extensionInfo}>
                <div style={styles.extensionNameRow}>
                  <span style={styles.extensionName}>{extension.name}</span>
                </div>
                <span style={styles.extensionDescription}>
                  {failed
                    ? "Unable to start. Saved data was kept."
                    : extension.description}
                </span>
              </div>
              {failed && (
                <Button
                  variant="secondary"
                  aria-label={`Retry ${extension.name}`}
                  disabled={retrying}
                  onClick={() => void extensions.retry(extension.id)}
                >
                  {retrying ? "Retrying…" : "Retry"}
                </Button>
              )}
              {canToggle ? (
                <Switch
                  checked={!isDisabled}
                  disabled={extensions.pendingOperations.has(extension.id)}
                  onCheckedChange={() => void extensions.toggle(extension.id)}
                  aria-label={extension.name}
                />
              ) : (
                !failed && <span style={styles.requiredBadge}>Always on</span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function IntegrationsSection({
  extensions,
  onConfigure,
  onBrowse,
}: {
  extensions: ExtensionSettings;
  onConfigure: (extension: ExtensionInfo) => void;
  onBrowse: () => void;
}) {
  return (
    <section className="settings-section">
      {extensions.overviewLoad.status === "ready" &&
        extensions.configurable.length === 0 && (
          <>
            <p className="settings-description">
              No integrations to configure. Extensions that need an account or
              settings appear here once you install them.
            </p>
            <Button onClick={onBrowse}>Open extension library</Button>
          </>
        )}
      <div style={styles.extensionList}>
        {extensions.configurable.map((extension) => (
          <div key={extension.id} style={styles.extensionRow}>
            <div style={styles.extensionInfo}>
              <span style={styles.extensionName}>{extension.name}</span>
              <span style={styles.extensionDescription}>
                {extension.description}
              </span>
            </div>
            <Button
              variant="secondary"
              aria-label={`Configure ${extension.name}`}
              onClick={() => onConfigure(extension)}
              style={styles.configButton}
            >
              <Icon name="settings" size={16} />
              Configure
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

function DataSection({
  onClearConversation,
}: {
  onClearConversation: () => Promise<boolean>;
}) {
  const confirm = useTimedConfirm();

  const [clearing, setClearing] = useState(false);
  const [failed, setFailed] = useState(false);
  const confirming = confirm.isArmed || clearing;
  const clear = async (event: MouseEvent) => {
    if (!confirm.press(event)) return;
    setClearing(true);
    setFailed(false);
    const cleared = await onClearConversation();
    if (!cleared) {
      setFailed(true);
      setClearing(false);
    }
  };

  return (
    <section className="settings-section">
      <p className="settings-description">
        Clear messages and recorded tool history from this device. Your saved
        memory and extension data stay.
      </p>
      {failed && (
        <Notice
          tone="error"
          message="Couldn’t clear your conversation. Check your chat and try again."
        />
      )}
      <div style={styles.confirmActions}>
        <Button
          variant="danger"
          onClick={clear}
          className={confirming ? "confirm" : undefined}
          loading={clearing}
          loadingLabel="Clearing…"
        >
          {confirming ? "Confirm clear" : "Clear conversation"}
        </Button>
        {confirming && (
          <Button
            variant="secondary"
            disabled={clearing}
            onClick={confirm.disarm}
            style={styles.cancelButton}
          >
            Cancel
          </Button>
        )}
      </div>
    </section>
  );
}

const styles: Record<string, CSSProperties> = {
  extensionList: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  extensionRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "9px 12px",
    background: "var(--field-bg)",
    borderRadius: "var(--radius-md)",
  },
  extensionInfo: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    flex: 1,
    minWidth: 0,
  },
  extensionName: {
    overflowWrap: "anywhere",
    fontSize: "14px",
    fontWeight: "750",
    color: "var(--text-primary)",
  },
  extensionDescription: {
    overflowWrap: "anywhere",
    fontSize: "12px",
    color: "var(--text-dim)",
  },
  requiredBadge: {
    fontSize: "12px",
    padding: "2px 6px",
    background: "var(--bg-tertiary)",
    borderRadius: "var(--radius-sm)",
    color: "var(--text-dim)",
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  confirmActions: {
    display: "flex",
    gap: "8px",
  },
  cancelButton: {
    width: "100%",
  },
  configButton: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    padding: "6px 10px",
    fontSize: "12px",
    flexShrink: 0,
  },
  extensionNameRow: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexWrap: "wrap",
  },
};
