import type { ModelProviderInfo } from "../../shared/model-provider";
import { Sky } from "../components/sky";
import { Icon } from "../components/ui/icons";
import { Field } from "../components/ui/field";
import { Button } from "../components/ui/button";
import { Notice } from "../components/ui/notice";
import { Select } from "../components/ui/select";
import {
  useState,
  useCallback,
  useRef,
  useEffect,
  type CSSProperties,
  type MouseEvent,
} from "react";
import {
  RagdollCharacter,
  CharacterController,
  getDefaultTheme,
} from "@vokality/ragdoll";
import { RenderBoundary } from "@vokality/ragdoll-extensions/ui";
import { useTimedConfirm } from "../hooks/use-timed-confirm";
import { ApiKeyInput } from "../components/api-key-input";
import type { SetupService } from "../application/setup-service";
import { isApplePlatform } from "../platform";

interface SetupScreenProps {
  /** A provider is ready to use. */
  onComplete: () => void;
  onBack: () => void;
  service: SetupService;
  reportError: (error: unknown) => void;
}

export function SetupScreen({
  onComplete,
  onBack,
  service,
  reportError,
}: SetupScreenProps) {
  const controller = useRef<CharacterController | null>(null);
  const [pending, setPending] = useState<
    "validate" | "remove" | "select" | null
  >(null);
  const isLoading = pending !== null;
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [providers, setProviders] = useState<ModelProviderInfo[]>([]);
  const [provider, setProvider] = useState<ModelProviderInfo | null>(null);
  useEffect(() => {
    let active = true;
    void service
      .listProviders()
      .then((items) => {
        if (!active) return;
        if (!items.length) throw new Error("No providers available.");
        setProviders(items);
        setProvider(items.find((item) => item.selected) ?? items[0] ?? null);
      })
      .catch((error: unknown) => {
        if (active)
          setError(
            error instanceof Error ? error.message : "Could not load providers",
          );
      });
    return () => {
      active = false;
    };
  }, [service, attempt]);

  const removeConfirm = useTimedConfirm();
  const theme = getDefaultTheme();

  const handleControllerReady = useCallback((ctrl: CharacterController) => {
    controller.current = ctrl;
    ctrl.setMood("smile", 0.5);
  }, []);

  const handleSubmit = async (key: string) => {
    if (!provider) return;
    setPending("validate");
    setError(null);

    controller.current?.setMood("thinking", 0.3);

    try {
      const result = await service.configureApiKey(provider.id, key);

      if (!result.success) {
        setError(result.error);
        controller.current?.setMood("sad", 0.3);
        return;
      }

      controller.current?.setMood("laugh", 0.3);
      controller.current?.triggerAction("wink", 0.5);
      onComplete();
    } catch (error) {
      setError(error instanceof Error ? error.message : "API key setup failed");
      controller.current?.setMood("sad", 0.3);
    } finally {
      setPending(null);
    }
  };

  const handleRemoveKey = async (event: MouseEvent) => {
    if (!provider || !removeConfirm.press(event)) return;
    setPending("remove");
    setError(null);
    try {
      const result = await service.clearKey(provider.id);
      if (!result.success) {
        setError(result.error);
        return;
      }
      const items = await service.listProviders();
      setProviders(items);
      setProvider(items.find((item) => item.id === provider.id) ?? null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not remove key");
    } finally {
      setPending(null);
    }
  };

  const handleSelectSaved = async () => {
    if (!provider) return;
    setPending("select");
    setError(null);
    try {
      const result = await service.selectProvider(provider.id);
      if (result.success) onComplete();
      else setError(result.error);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not select provider",
      );
    } finally {
      setPending(null);
    }
  };

  const handleOpenPlatform = async () => {
    if (!provider) return;
    try {
      const result = await service.openApiKeyPage(provider);
      if (!result.success) setError(result.error);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not open the API key page",
      );
    }
  };

  const returning = providers.some((item) => item.configured);

  return (
    <div className="setup-screen" style={styles.container}>
      {/* Drag region for window */}
      <div style={styles.dragRegion} className="drag-region" />

      {/* Character */}
      <div
        style={styles.characterContainer}
        className="setup-character"
        data-compact={provider?.configured}
      >
        <Sky />
        <RenderBoundary fallback={null}>
          <RagdollCharacter
            onControllerReady={handleControllerReady}
            onEventSubscriberError={reportError}
            theme={theme}
            variant="human"
          />
        </RenderBoundary>
      </div>

      {/* Setup card */}
      <div style={styles.card} className="card enter-2">
        <h1 style={styles.title}>{returning ? "AI provider" : "Meet Lumen"}</h1>
        <p style={styles.subtitle}>
          {provider?.configured
            ? "Use your saved key or enter a new one."
            : "Choose a provider and add your API key."}
        </p>

        {provider && (
          <Field label="Provider" style={{ marginBottom: 14 }}>
            {(control) => (
              <Select
                {...control}
                aria-label="Provider"
                value={provider.id}
                disabled={isLoading}
                onValueChange={(id) => {
                  const selected = providers.find((item) => item.id === id);
                  if (selected) {
                    setProvider(selected);
                    setError(null);
                    removeConfirm.disarm();
                  }
                }}
                options={providers.map((item) => ({
                  value: item.id,
                  label: `${item.name} · ${item.model}`,
                }))}
              />
            )}
          </Field>
        )}
        {provider?.configured && (
          <Button
            variant="primary"
            style={{ width: "100%", marginBottom: 16 }}
            disabled={isLoading}
            loading={pending === "select"}
            loadingLabel="Opening chat…"
            onClick={handleSelectSaved}
          >
            Use saved {provider.name} key
          </Button>
        )}
        {provider ? (
          <ApiKeyInput
            key={provider.id}
            providerName={provider.name}
            keyPlaceholder={provider.keyPlaceholder}
            onSubmit={handleSubmit}
            isLoading={pending === "validate"}
            disabled={isLoading}
            hasSavedKey={provider.configured}
            error={error}
          />
        ) : error ? (
          <>
            <Notice tone="error" message={error} />
            <Button
              variant="primary"
              style={{ width: "100%", marginTop: 8 }}
              onClick={() => {
                setError(null);
                setAttempt((n) => n + 1);
              }}
            >
              <Icon name="retry" /> Try again
            </Button>
          </>
        ) : (
          <p role="status" style={styles.subtitle}>
            Loading providers…
          </p>
        )}
        {provider?.configured && (
          <Button
            variant={removeConfirm.isArmed ? "danger" : "ghost"}
            style={{ width: "100%", marginTop: 12 }}
            disabled={isLoading}
            loading={pending === "remove"}
            loadingLabel="Removing…"
            onClick={handleRemoveKey}
          >
            {removeConfirm.isArmed
              ? `Remove ${provider.name} key?`
              : `Remove saved ${provider.name} key`}
          </Button>
        )}
        {providers.some((item) => item.selected && item.configured) && (
          <Button
            variant="ghost"
            style={{ width: "100%", marginTop: 12 }}
            disabled={isLoading}
            onClick={onBack}
          >
            Back to chat
          </Button>
        )}
      </div>

      {/* Help link */}
      {provider && (
        <Button
          variant="ghost"
          disabled={isLoading}
          onClick={handleOpenPlatform}
          style={styles.helpLink}
          className="no-drag enter-3"
        >
          <Icon name="key" size={16} />
          Get your {provider.name} API key
          <Icon name="external" size={12} />
        </Button>
      )}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  container: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "safe center",
    height: "100%",
    width: "100%",
    padding: isApplePlatform() ? "36px 20px 20px" : "20px",
    background: "var(--bg-primary)",
    position: "relative",
    overflowY: "auto",
    overflowX: "hidden",
  },
  dragRegion: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: "32px",
  },
  characterContainer: {
    width: "min(100%, 280px)",
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: "6px",
    position: "relative",
    zIndex: 1,
  },
  card: {
    width: "100%",
    maxWidth: "382px",
    padding: "22px",
    flexShrink: 0,
    position: "relative",
    zIndex: 1,
  },
  title: {
    fontFamily: "var(--font-display)",
    lineHeight: 1.15,
    fontSize: "30px",
    fontWeight: "600",
    letterSpacing: "-0.02em",
    color: "var(--text-primary)",
    margin: "0 0 8px 0",
    textAlign: "center",
  },
  subtitle: {
    fontSize: "14px",
    color: "var(--text-muted)",
    margin: "0 0 18px 0",
    textAlign: "center",
  },
  helpLink: {
    marginTop: "10px",
    fontSize: "13px",
    position: "relative",
    zIndex: 1,
  },
};
