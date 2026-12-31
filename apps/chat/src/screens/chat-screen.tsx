import { Notice } from "../components/ui/notice";
import type { HostPresentation } from "../../shared/host-presentation";
import { availableAppUpdate, type AppUpdate } from "../../shared/app-update";
import { Wordmark } from "../components/sky";
import { Icon } from "../components/ui/icons";
import { Button, IconButton } from "../components/ui/button";
import type { ExperienceService } from "../application/experience-service";
import type { ConnectionManagementService } from "../application/connection-management-service";
import type { ScheduledActionService } from "../application/scheduled-action-service";
import {
  useState,
  useSyncExternalStore,
  useCallback,
  useEffect,
  useRef,
  type CSSProperties,
} from "react";
import type { CharacterController } from "@vokality/ragdoll";
import {
  ControlledSlotBar,
  useVisibleSlots,
} from "@vokality/ragdoll-extensions/ui";
import { CharacterView } from "../components/character-view";
import { ChatInput, type DraftEditor } from "../components/chat-input";
import { SettingsModal } from "../components/settings-modal";
import { SuggestionChips } from "../components/suggestion-chips";
import { useExtensionSlots } from "../hooks/use-extension-slots";
import type { ChatService } from "../application/chat-service";
import type { CharacterCommandService } from "../application/character-command-service";
import type { ExtensionSlotService } from "../application/extension-slot-service";
import type { ConversationPanelService } from "../application/conversation-panel-service";
import type { ConversationAppClient } from "../application/conversation-app-client";
import type { DraftMaterialService } from "../application/draft-material-service";
import type { ChatDraft } from "../../shared/conversation";
import { getRecovery, type SentMaterials } from "../domain/chat";
import type { ExtensionManagementService } from "../application/extension-management-service";
import { isApplePlatform } from "../platform";

interface ChatScreenProps {
  experience: ExperienceService;
  onConfigureProvider: () => void;
  chatService: ChatService;
  characterCommands: CharacterCommandService;
  extensionSlots: ExtensionSlotService;
  conversationPanels: ConversationPanelService;
  conversationApps: ConversationAppClient;
  draftMaterials: DraftMaterialService;
  extensions: ExtensionManagementService;
  connections: ConnectionManagementService;
  scheduled: ScheduledActionService;
  reportError: (error: unknown) => void;
}

export function ChatScreen({
  experience,
  onConfigureProvider,
  chatService,
  characterCommands,
  extensionSlots: extensionSlotService,
  conversationPanels,
  conversationApps,
  draftMaterials,
  extensions,
  connections,
  scheduled,
  reportError,
}: ChatScreenProps) {
  // The chat session outlives each portrait. Route commands to the current
  // controller without restarting onboarding or replacing IPC listeners.
  const [presentation, setPresentation] = useState<HostPresentation>({
    offline: false,
    motion: "full",
  });
  useEffect(
    () => experience.watchPresentation(setPresentation, reportError),
    [experience, reportError],
  );
  const [notificationsBlocked, setNotificationsBlocked] = useState(false);
  const [appUpdate, setAppUpdate] = useState<AppUpdate | null>(null);
  useEffect(
    () => experience.watchAppUpdate(setAppUpdate, reportError),
    [experience, reportError],
  );
  const updateAvailable = availableAppUpdate(appUpdate) !== null;
  useEffect(
    () =>
      experience.watchNotificationsBlocked(
        setNotificationsBlocked,
        reportError,
      ),
    [experience, reportError],
  );
  const [stoppedExtension, setStoppedExtension] = useState<string | null>(null);
  useEffect(
    () => experience.watchStoppedExtension(setStoppedExtension, reportError),
    [experience, reportError],
  );
  const portrait = useRef<CharacterController | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const openSettings = useCallback(() => {
    // Settings is where a stopped extension is retried.
    setStoppedExtension(null);
    setIsSettingsOpen(true);
  }, []);

  const {
    settings,
    visibleItems,
    isReady,
    isStreaming,
    isLoading: isChatLoading,
    error,
  } = useSyncExternalStore(chatService.subscribe, chatService.getSnapshot);
  const {
    sendMessage: sendChatMessage,
    answerQuestion,
    stopStreaming,
    changeTheme,
    changeVariant,
    clearConversation,
    clearError,
    onFunctionCall,
  } = chatService;

  const personal = useSyncExternalStore(
    experience.subscribe,
    experience.getSnapshot,
  );
  const isLoading = isChatLoading || personal?.busy === true;
  useEffect(() => {
    const unsubscribe = experience.reactions((reaction) => {
      if (portrait.current) characterCommands.react(portrait.current, reaction);
    });
    const stop = experience.start(reportError);
    return () => {
      unsubscribe();
      stop();
    };
  }, [experience, characterCommands, reportError]);

  // Get extension slots from extensions
  const extensionSlots = useExtensionSlots(extensionSlotService);
  const activeSlotId = useSyncExternalStore(
    extensionSlotService.subscribe,
    extensionSlotService.getActiveCardSnapshot,
    extensionSlotService.getActiveCardSnapshot,
  );
  const visibleSlots = useVisibleSlots(extensionSlots);
  const activeSlot =
    visibleSlots.find((slot) => slot.id === activeSlotId) ?? null;
  const setActiveSlotId = extensionSlotService.selectCard;
  const composer = useRef<DraftEditor>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const closePanel = useCallback(() => {
    // The collapsed tray keeps its active button mounted but hidden.
    const target =
      document.querySelector<HTMLButtonElement>(".extension-slot-folder") ??
      dockRef.current?.querySelector<HTMLButtonElement>(
        'button[aria-pressed="true"]',
      );
    target?.focus({ preventScroll: true });
    void setActiveSlotId(null);
  }, [setActiveSlotId]);

  useEffect(() => {
    return onFunctionCall((name, args) => {
      const controller = portrait.current;
      if (!controller) return;
      try {
        characterCommands.execute(controller, name, args);
      } catch (error) {
        // Commands arrive over IPC from extensions; a malformed one is
        // reported, not thrown out of the listener.
        reportError(error);
      }
    });
  }, [characterCommands, reportError, onFunctionCall]);

  const handleControllerReady = useCallback((ctrl: CharacterController) => {
    portrait.current = ctrl;
    ctrl.setMood("smile", 0.5);
  }, []);

  const handleSendMessage = useCallback(
    async (message: ChatDraft, materials: SentMaterials): Promise<boolean> => {
      if (isLoading) return false;

      const result = await sendChatMessage(message, materials);

      return result.success || result.saved === true;
    },
    [isLoading, sendChatMessage],
  );

  // Cmd/Ctrl+, opens settings — the platform convention for preferences.
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.repeat &&
        (event.key === "," || event.code === "Comma")
      ) {
        event.preventDefault();
        openSettings();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [openSettings]);

  const handleClearConversation = useCallback(async () => {
    if (!(await clearConversation())) return false;
    setIsSettingsOpen(false);
    portrait.current?.setMood("smile", 0.3);
    return true;
  }, [clearConversation]);

  const focusComposer = useCallback(() => composer.current?.focus(), []);
  const draftMessage = useCallback(
    (text: string) => composer.current?.prepare(text) ?? false,
    [],
  );

  const recovery = getRecovery(visibleItems);
  const handleRetry = useCallback(() => {
    if (isLoading || recovery?.kind !== "retry") return;
    composer.current?.focus();
    void sendChatMessage(recovery.request);
  }, [isLoading, recovery, sendChatMessage]);
  const handleStop = useCallback(() => {
    if (isChatLoading) void stopStreaming();
    else void experience.cancel().catch(reportError);
  }, [experience, isChatLoading, reportError, stopStreaming]);
  const visibleError =
    error && !(recovery && presentation.offline) ? error : null;
  const banner = getBanner();

  /** One banner at a time, the most urgent first. */
  function getBanner(): { message: string; dismiss(): void } | null {
    if (visibleError) return { message: visibleError, dismiss: clearError };
    if (stoppedExtension)
      return {
        message: `${stoppedExtension} keeps stopping, so it is off for now. Retry it in Settings, under Extensions.`,
        dismiss: () => setStoppedExtension(null),
      };
    if (notificationsBlocked)
      return {
        message:
          "Your computer blocked a notification. Allow Lumen in notification settings.",
        dismiss: () => setNotificationsBlocked(false),
      };
    return null;
  }

  return (
    <div
      className="chat-screen"
      data-motion={presentation.motion}
      style={styles.container}
    >
      <div style={styles.dragRegion} className="drag-region" />

      <header className="chat-header" style={styles.header}>
        <IconButton
          type="button"
          onClick={openSettings}
          className="spin-hover no-drag"
          aria-label="Open settings"
          data-update={updateAvailable || undefined}
          aria-description={
            updateAvailable ? "A Lumen update is available" : undefined
          }
          title={
            updateAvailable ? "Settings · Lumen update available" : "Settings"
          }
          aria-keyshortcuts="Meta+, Control+,"
        >
          <Icon name="settings" size={22} />
        </IconButton>

        <span className="network-status" role="status">
          {presentation.offline ? "Offline" : ""}
        </span>
        <Wordmark />
        {extensionSlots.length > 0 && (
          <div
            ref={dockRef}
            className="extension-dock no-drag"
            style={styles.extensionDock}
          >
            <ControlledSlotBar
              slots={extensionSlots}
              activeSlotId={activeSlotId}
              onSlotClick={setActiveSlotId}
            />
          </div>
        )}
      </header>

      {banner && (
        <Notice
          className="banner-error"
          tone="error"
          message={banner.message}
          action={
            <IconButton
              variant="plain"
              type="button"
              className="dismiss"
              onClick={banner.dismiss}
              aria-label="Dismiss"
            >
              <Icon name="close" size={14} />
            </IconButton>
          }
        />
      )}

      <CharacterView
        motion={presentation.motion}
        conversation={{
          items: visibleItems,
          isReady,
          isStreaming,
          panels: conversationPanels,
          apps: conversationApps,
          onDraft: draftMessage,
          loadPreview: draftMaterials.preview,
          onAnswer: answerQuestion,
          onAnswered: focusComposer,
          recovery: isLoading ? undefined : recovery,
          onRetry: handleRetry,
        }}
        watchActivity={experience.watchActivity}
        activeSlot={activeSlot}
        onClosePanel={closePanel}
        themeId={settings.theme}
        variantId={settings.variant}
        onControllerReady={handleControllerReady}
        onEventSubscriberError={reportError}
      />

      {personal?.error && !isLoading && (
        <Notice
          className="banner-error"
          tone="error"
          message={personal.error}
          action={
            <Button
              variant="plain"
              className="chip"
              onClick={() => void experience.retry().catch(reportError)}
            >
              Try again
            </Button>
          }
        />
      )}
      {(visibleItems.length === 0 || personal?.needsFirstAction) &&
        !activeSlot &&
        !visibleError &&
        !recovery &&
        !personal?.error && (
          <SuggestionChips
            disabled={isLoading}
            empty={visibleItems.length === 0}
            slots={visibleSlots}
            onPick={(prompt) => composer.current?.prepare(prompt)}
          />
        )}

      <ChatInput
        ref={composer}
        activeSlot={activeSlot}
        materials={draftMaterials}
        onSend={handleSendMessage}
        onStop={handleStop}
        isBusy={isLoading}
        placeholder={
          presentation.offline ? "Offline · Write a draft…" : "Message Lumen…"
        }
      />

      <SettingsModal
        appUpdate={appUpdate}
        experience={experience}
        connections={connections}
        scheduled={scheduled}
        service={extensions}
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        currentTheme={settings.theme}
        currentVariant={settings.variant}
        onThemeChange={changeTheme}
        onVariantChange={changeVariant}
        onClearConversation={handleClearConversation}
        onConfigureProvider={() => {
          setIsSettingsOpen(false);
          onConfigureProvider();
        }}
      />
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  container: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    width: "100%",
    background: "var(--bg-primary)",
    position: "relative",
    overflow: "hidden",
  },
  dragRegion: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: "32px",
    zIndex: 10,
  },
  header: {
    width: "100%",
    maxWidth: "var(--chat-shell-width)",
    alignSelf: "center",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    flexWrap: "nowrap",
    flexShrink: 0,
    padding: isApplePlatform() ? "34px 20px 8px" : "20px 20px 8px",
    position: "relative",
    zIndex: 1,
  },
  extensionDock: {
    marginLeft: "auto",
    display: "flex",
    justifyContent: "flex-end",
    minWidth: 0,
    overflow: "visible",
    padding: "2px",
  },
};
