import { Notice } from "./ui/notice";
import { Icon } from "./ui/icons";
import { Field, type FieldControlProps } from "./ui/field";
import { Switch } from "./ui/switch";
import { Button } from "./ui/button";
import { TextInput } from "./ui/input";
import { Select } from "./ui/select";
import type { CSSProperties } from "react";
import type { ConfigField, OAuthState } from "@vokality/ragdoll-extensions";
import type { ExtensionManagementService } from "../application/extension-management-service";
import { useExtensionConfiguration } from "../hooks/use-extension-configuration";
import { ModalShell } from "./modal-shell";

interface ExtensionConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBack?: () => void;
  extensionId: string;
  extensionName: string;
  hasOAuth: boolean;
  hasConfig: boolean;
  onConfigured?: () => void;
  service: ExtensionManagementService;
}

export function ExtensionConfigModal({
  isOpen,
  onClose,
  onBack,
  extensionId,
  extensionName,
  hasOAuth,
  hasConfig,
  onConfigured,
  service,
}: ExtensionConfigModalProps) {
  const configuration = useExtensionConfiguration(service, {
    extensionId,
    hasConfig,
    hasOAuth,
    isOpen,
    onConfigured,
  });

  if (!isOpen) return null;

  const isLoading =
    !configuration.error &&
    ((hasConfig && !configuration.schema) ||
      (hasOAuth && !configuration.oauth));
  const isConfigComplete = !hasConfig || configuration.status?.isConfigured;
  const isOAuthComplete = !hasOAuth || configuration.oauth?.isAuthenticated;

  return (
    <ModalShell
      title={`Configure ${extensionName}`}
      maxWidth={400}
      onClose={onClose}
      onBack={onBack}
    >
      {configuration.error && (
        <Notice tone="error" message={configuration.error} />
      )}

      {isLoading && (
        <p role="status" style={styles.statusText}>
          Loading settings…
        </p>
      )}

      {!isLoading && (
        <ConfigurationSummary
          isConfigComplete={!!isConfigComplete}
          isOAuthComplete={!!isOAuthComplete}
        />
      )}

      {hasConfig && <ConfigurationFields configuration={configuration} />}

      {/* OAuth Section */}
      {hasOAuth && (
        <section style={styles.section}>
          <h3 style={styles.sectionTitle}>Account</h3>
          <OAuthStatusCard
            state={configuration.oauth}
            onConnect={() => void configuration.connect()}
            onDisconnect={() => void configuration.disconnect()}
          />
        </section>
      )}
    </ModalShell>
  );
}

type ExtensionConfiguration = ReturnType<typeof useExtensionConfiguration>;

function ConfigurationFields({
  configuration,
}: {
  configuration: ExtensionConfiguration;
}) {
  if (!configuration.schema) return null;
  const missingFields = new Set(configuration.status?.missingFields ?? []);
  return (
    <section style={styles.section}>
      <h3 style={styles.sectionTitle}>Settings</h3>
      <div style={styles.fieldList}>
        {Object.entries(configuration.schema).map(([key, field]) => (
          <ConfigFieldInput
            key={key}
            field={field}
            value={configuration.values[key]}
            onChange={(value) => configuration.changeValue(key, value)}
            isMissing={missingFields.has(key)}
          />
        ))}
      </div>
      <Button
        variant="primary"
        onClick={() => void configuration.save()}
        loading={configuration.saving}
        loadingLabel="Saving…"
        style={styles.saveButton}
      >
        Save settings
      </Button>
    </section>
  );
}

function ConfigurationSummary({
  isConfigComplete,
  isOAuthComplete,
}: {
  isConfigComplete: boolean;
  isOAuthComplete: boolean;
}) {
  const isFullyConfigured = isConfigComplete && isOAuthComplete;
  return (
    <section style={styles.summarySection}>
      <div style={styles.statusSummary}>
        {isFullyConfigured ? (
          <>
            <Icon name="success" color="var(--success)" />
            <span style={styles.statusText}>Ready to use</span>
          </>
        ) : (
          <>
            <Icon name="warning" color="var(--warning)" />
            <span style={styles.statusText}>
              {!isConfigComplete && !isOAuthComplete
                ? "Fill in the required settings and connect your account to finish"
                : !isConfigComplete
                  ? "Fill in the required settings to finish"
                  : "Connect your account to finish"}
            </span>
          </>
        )}
      </div>
    </section>
  );
}

// Config Field Input Component
interface ConfigFieldInputProps {
  field: ConfigField;
  value: string | number | boolean | undefined;
  onChange: (value: string | number | boolean | undefined) => void;
  isMissing?: boolean;
}

function ConfigFieldInput({
  field,
  value,
  onChange,
  isMissing,
}: ConfigFieldInputProps) {
  const renderInput = (control: FieldControlProps) => {
    switch (field.type) {
      case "string":
        return (
          <TextInput
            {...control}
            type={field.secret ? "password" : "text"}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
            placeholder={
              field.placeholder ?? `Enter ${field.label.toLowerCase()}`
            }
            minLength={field.minLength}
            maxLength={field.maxLength}
          />
        );

      case "number":
        return (
          <TextInput
            {...control}
            type="number"
            value={typeof value === "number" ? value : ""}
            onChange={(e) =>
              onChange(
                Number.isNaN(e.target.valueAsNumber)
                  ? undefined
                  : e.target.valueAsNumber,
              )
            }
            placeholder={
              field.placeholder ?? `Enter ${field.label.toLowerCase()}`
            }
            min={field.min}
            max={field.max}
            step={field.step}
          />
        );

      case "boolean":
        return (
          <Switch
            {...control}
            onCheckedChange={onChange}
            checked={value === true}
            aria-label={field.label}
          />
        );

      case "select":
        return (
          <Select
            {...control}
            value={typeof value === "string" ? value : ""}
            onValueChange={onChange}
            options={[
              { value: "", label: "Select " + field.label.toLowerCase() },
              ...(field.options ?? []),
            ]}
          />
        );

      case "date":
      case "time":
        return (
          <TextInput
            {...control}
            type={field.type}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value || undefined)}
            {...(field.type === "date"
              ? { min: field.min, max: field.max }
              : {})}
          />
        );

      default:
        return null;
    }
  };

  return (
    <Field
      label={field.label}
      required={field.required}
      invalid={isMissing}
      description={field.description}
      descriptionPosition="before"
    >
      {renderInput}
    </Field>
  );
}

// OAuth Status Card Component
interface OAuthStatusCardProps {
  state: OAuthState | null;
  onConnect: () => void;
  onDisconnect: () => void;
}

function OAuthStatusCard({
  state,
  onConnect,
  onDisconnect,
}: OAuthStatusCardProps) {
  const getStatusDisplay = () => {
    if (!state) return { label: "Loading…", color: "var(--text-muted)" };

    switch (state.status) {
      case "connected":
        return { label: "Connected", color: "var(--success)" };
      case "connecting":
        return { label: "Connecting…", color: "var(--accent)" };
      case "expired":
        return { label: "Session expired", color: "var(--warning)" };
      case "error":
        return { label: "Error", color: "var(--error)" };
      default:
        return { label: "Not connected", color: "var(--text-muted)" };
    }
  };

  const status = getStatusDisplay();
  const isConnecting = state?.status === "connecting";

  return (
    <div style={styles.oauthCard}>
      <div style={styles.oauthStatus}>
        <span style={{ ...styles.statusDot, backgroundColor: status.color }} />
        <span style={styles.statusLabel}>{status.label}</span>
      </div>

      {state?.error && <div style={styles.oauthError}>{state.error}</div>}

      <div style={styles.oauthActions}>
        {state?.isAuthenticated ? (
          <Button
            variant="secondary"
            onClick={onDisconnect}
            style={styles.oauthButton}
          >
            Disconnect
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={onConnect}
            disabled={!state}
            loading={isConnecting}
            loadingLabel="Opening browser…"
            style={styles.oauthButton}
          >
            Connect account
          </Button>
        )}
        {isConnecting && (
          // The browser tab may have been closed without signing in.
          <Button
            variant="secondary"
            onClick={onDisconnect}
            style={styles.oauthButton}
          >
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

// Styles
const styles: Record<string, CSSProperties> = {
  section: {
    marginBottom: "20px",
  },
  summarySection: {
    marginBottom: "16px",
  },
  sectionTitle: {
    font: "var(--type-section)",
    color: "var(--text-primary)",
    margin: "0 0 12px 0",
  },
  fieldList: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  },
  saveButton: {
    width: "100%",
    marginTop: "16px",
    padding: "8px 12px",
  },
  oauthCard: {
    padding: "12px",
    background: "var(--field-bg)",
    borderRadius: "var(--radius-md)",
    border: "1px solid var(--border)",
  },
  oauthStatus: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    marginBottom: "12px",
  },
  statusDot: {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
  },
  statusLabel: {
    fontSize: "14px",
    fontWeight: "750",
    color: "var(--text-primary)",
  },
  oauthError: {
    fontSize: "12px",
    color: "var(--error)",
    marginBottom: "12px",
    padding: "8px",
    background: "var(--error-dim)",
    borderRadius: "var(--radius-sm)",
  },
  oauthActions: {
    display: "flex",
    gap: "8px",
  },
  oauthButton: {
    padding: "8px 12px",
    fontSize: "13px",
  },
  statusSummary: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "10px 12px",
    background: "var(--field-bg)",
    borderRadius: "var(--radius-md)",
  },
  statusText: {
    fontSize: "14px",
    color: "var(--text-primary)",
  },
};
