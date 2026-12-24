import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RenderBoundary } from "@vokality/ragdoll-extensions/ui";
import { App } from "./App";
import { createRendererServices } from "./application/renderer-services";
import { ErrorScreen } from "./components/error-screen";
import "./styles/global.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Failed to find root element");
}

const services = createRendererServices(window.electronAPI);
// Outside React, so that no reply is missed while the screen changes.
void services.chat.start();

createRoot(rootElement).render(
  <StrictMode>
    <RenderBoundary
      fallback={
        <ErrorScreen
          title="Lumen can’t show this window"
          message="Your conversation is saved. Reload to continue."
          actionLabel="Reload"
          onAction={() => window.location.reload()}
        />
      }
    >
      <App services={services} />
    </RenderBoundary>
  </StrictMode>,
);
