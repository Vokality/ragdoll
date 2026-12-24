import { Activity, useEffect, useState } from "react";
import { ErrorScreen } from "./components/error-screen";
import { LoadingScreen } from "./components/loading-screen";
import type { AppState } from "./application/app-service";
import type { RendererServices } from "./application/renderer-services";
import { ChatScreen } from "./screens/chat-screen";
import { SetupScreen } from "./screens/setup-screen";

export interface AppProps {
  services: RendererServices;
}

export function App({ services }: AppProps) {
  const [appState, setAppState] = useState<AppState>("loading");
  const [attempt, setAttempt] = useState(0);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [choosingProvider, setChoosingProvider] = useState(false);

  useEffect(() => {
    let active = true;
    void services.app
      .resolveInitialState()
      .then((state) => {
        if (active) setAppState(state);
      })
      .catch((error: unknown) => {
        if (active) {
          setStartupError(
            error instanceof Error
              ? error.message
              : "Application startup failed",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [services.app, attempt]);

  if (startupError) {
    return (
      <ErrorScreen
        title="Couldn’t start Lumen"
        message={startupError}
        actionLabel="Try again"
        onAction={() => {
          setStartupError(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  if (appState === "loading") return <LoadingScreen />;

  const closeSetup = () => {
    setAppState("ready");
    setChoosingProvider(false);
  };

  return (
    <>
      {appState === "ready" && (
        // Hidden rather than removed, so a half-written message survives.
        <Activity mode={choosingProvider ? "hidden" : "visible"}>
          <ChatScreen
            experience={services.experience}
            chatService={services.chat}
            characterCommands={services.characterCommands}
            extensionSlots={services.extensionSlots}
            conversationPanels={services.conversationPanels}
            conversationApps={services.conversationApps}
            draftMaterials={services.draftMaterials}
            connections={services.connections}
            scheduled={services.scheduled}
            extensions={services.extensions}
            reportError={services.reportError}
            onConfigureProvider={() => setChoosingProvider(true)}
          />
        </Activity>
      )}
      {(appState === "setup-api-key" || choosingProvider) && (
        <SetupScreen
          service={services.setup}
          reportError={services.reportError}
          onComplete={() => {
            // Whatever stopped the last reply was with the previous key.
            services.chat.clearError();
            closeSetup();
          }}
          onBack={closeSetup}
        />
      )}
    </>
  );
}
