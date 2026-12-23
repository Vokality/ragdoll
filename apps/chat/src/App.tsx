import { useEffect, useState } from "react";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icons";
import { Sky, Wordmark } from "./components/sky";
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
      <main className="welcome application-error" role="alert">
        <Sky />
        <Wordmark />
        <h1>Couldn’t start Lumen</h1>
        <p>{startupError}</p>
        <Button
          variant="primary"
          onClick={() => {
            setStartupError(null);
            setAttempt((n) => n + 1);
          }}
        >
          <Icon name="retry" />
          Try again
        </Button>
      </main>
    );
  }

  if (appState === "loading") return <LoadingScreen />;

  if (appState === "setup-api-key") {
    return (
      <SetupScreen
        service={services.setup}
        reportError={services.reportError}
        onComplete={() => {
          // Whatever stopped the last reply was with the previous key.
          services.chat.clearError();
          setAppState("ready");
        }}
        onBack={() => setAppState("ready")}
      />
    );
  }

  return (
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
      onConfigureProvider={() => setAppState("setup-api-key")}
    />
  );
}
