import type { ExtensionInfo } from "../../shared/extensions";
import {
  AppearanceSettings,
  type AppearanceSettingsProps,
} from "./appearance-settings";
import { Icon } from "./ui/icons";
import { Button } from "./ui/button";
import { ExtensionLibrary } from "./extension-library";
import { Switch } from "./ui/switch";
import { ProfileSection } from "./profile-section";
import type { ExperienceService } from "../application/experience-service";
import { ConnectionsSection } from "./connections-section";
import type { ConnectionManagementService } from "../application/connection-management-service";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ExtensionConfigModal } from "./extension-config-modal";
import { useTimedConfirm } from "../hooks/use-timed-confirm";
import type { ExtensionManagementService } from "../application/extension-management-service";
import { useExtensionSettings } from "../hooks/use-extension-settings";
import { ModalShell } from "./modal-shell";

import "./settings-modal.css";

type ExtensionSettings = ReturnType<typeof useExtensionSettings>;

interface SettingsModalProps extends AppearanceSettingsProps {
  experience: ExperienceService;
  isOpen: boolean;
  onClose: () => void;
  onClearConversation: () => Promise<boolean>;
  onConfigureProvider: () => void;
  service: ExtensionManagementService;
  connections: ConnectionManagementService;
}

type SettingsPage =
  | "home"
  | "profile"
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
}: SettingsModalProps) {
  const [detail, setDetail] = useState<string>();
  const [page, setPage] = useState<SettingsPage>("home");
  const [visited, setVisited] = useState<SettingsPage[]>(["home"]);
  const [configModalExtension, setConfigModalExtension] =
    useState<ExtensionInfo | null>(null);
  const extensions = useExtensionSettings(service, true);
  const contentRef = useRef<HTMLDivElement>(null);
  const returnPage = useRef<SettingsPage | null>(null);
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
      case "home":
        return menu(ROOT_PAGES);
      case "extensions":
        return menu(EXTENSION_PAGES);
      case "profile":
        return <ProfileSection service={experience} />;
      case "connections":
        return <ConnectionsSection service={connections} />;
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
            <div className="settings-feedback" role="alert">
              <p>{extensions.overviewLoad.message}</p>
              <Button
                variant="secondary"
                onClick={() => void extensions.refresh()}
              >
                Try again
              </Button>
            </div>
          )}
          {page === "features" && extensions.notice && (
            <p className="settings-feedback" role="alert">
              {extensions.notice.text}
            </p>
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
}: {
  extensions: ExtensionSettings;
  onConfigure: (extension: ExtensionInfo) => void;
}) {
  return (
    <section className="settings-section">
      {extensions.overviewLoad.status === "ready" &&
        extensions.configurable.length === 0 && (
          <p className="settings-description">
            No integrations to configure. You can add more through the extension
            library.
          </p>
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
  const clear = async () => {
    setClearing(true);
    setFailed(false);
    const cleared = await onClearConversation();
    if (!cleared) {
      setFailed(true);
      setClearing(false);
      confirm.disarm();
    }
  };

  return (
    <section className="settings-section">
      <p className="settings-description">
        Clear messages and recorded tool history from this device. Your saved
        memory and extension data stay.
      </p>
      {failed && (
        <p className="settings-feedback" role="alert">
          Couldn’t clear your conversation. Check your chat and try again.
        </p>
      )}
      {confirm.isArmed || clearing ? (
        <div className="animate-fadeIn" style={styles.confirmActions}>
          <Button
            variant="danger"
            onClick={clear}
            className="confirm"
            loading={clearing}
            loadingLabel="Clearing…"
          >
            Confirm Clear
          </Button>
          <Button
            variant="secondary"
            disabled={clearing}
            onClick={confirm.disarm}
            style={styles.cancelButton}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <Button variant="danger" onClick={confirm.arm}>
          Clear Conversation
        </Button>
      )}
    </section>
  );
}

const styles: Record<string, CSSProperties> = {
  sectionTitle: {
    fontSize: "17px",
    fontWeight: "600",
    color: "var(--text-dim)",
    fontFamily: "var(--font-display)",
    margin: "0 0 8px 0",
  },
  smallButton: {
    padding: "6px 10px",
    fontSize: "12px",
    width: "auto",
    flexShrink: 0,
  },
  confirmHint: {
    marginTop: "8px",
    fontSize: "12px",
    color: "var(--text-muted)",
  },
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
  emptyState: {
    padding: "16px",
    textAlign: "center",
    fontSize: "13px",
    color: "var(--text-dim)",
    background: "var(--field-bg)",
    borderRadius: "var(--radius-md)",
  },
  extensionNameRow: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexWrap: "wrap",
  },
};
