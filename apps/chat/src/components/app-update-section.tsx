import { useState } from "react";
import { availableAppUpdate, type AppUpdate } from "../../shared/app-update";
import type { ExperienceService } from "../application/experience-service";
import { Button } from "./ui/button";

function message(update: AppUpdate): string {
  switch (update.status) {
    case "idle":
      return "Lumen checks for updates automatically.";
    case "checking":
      return "Checking for updates…";
    case "current":
      return "You’re up to date.";
    case "failed":
      return "Couldn’t update Lumen. Your version hasn’t changed. Check your connection and try again.";
    case "downloading":
      return `Downloading Lumen ${update.version}…`;
    case "ready":
      return `Lumen ${update.version} will install when you quit. Save any drafts before restarting.`;
    case "restarting":
      return `Restarting to install Lumen ${update.version}…`;
    case "manual":
      return update.format === "deb"
        ? `Lumen ${update.version} is available. Use your package manager or download the new .deb.`
        : `Lumen ${update.version} is available. Download the portable app and replace this copy after quitting.`;
  }
}

export function AppUpdateSection({
  update,
  service,
}: {
  update: AppUpdate;
  service: Pick<ExperienceService, "checkAppUpdate" | "applyAppUpdate">;
}) {
  const [error, setError] = useState(false);
  const busy =
    update.status === "checking" ||
    update.status === "downloading" ||
    update.status === "restarting";
  const available = availableAppUpdate(update);
  const action = async () => {
    setError(false);
    try {
      if (available) await service.applyAppUpdate(available.version);
      else await service.checkAppUpdate();
    } catch {
      setError(true);
    }
  };
  return (
    <section className="app-update" aria-label="Lumen updates">
      <strong>Lumen {update.installed}</strong>
      <p role="status">{message(update)}</p>
      {error && (
        <p role="alert">
          Couldn’t start this action. Your version hasn’t changed. Try again.
        </p>
      )}
      <Button
        variant={available ? "primary" : "secondary"}
        onClick={() => void action()}
        loading={busy}
        loadingLabel={
          update.status === "downloading"
            ? "Downloading…"
            : update.status === "restarting"
              ? "Restarting…"
              : "Checking…"
        }
      >
        {update.status === "ready"
          ? "Restart and update"
          : update.status === "manual"
            ? "View downloads"
            : update.status === "failed"
              ? "Try again"
              : "Check for updates"}
      </Button>
    </section>
  );
}
