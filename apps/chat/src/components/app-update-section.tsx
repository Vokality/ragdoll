import { useState } from "react";
import { availableAppUpdate, type AppUpdate } from "../../shared/app-update";
import type { ExperienceService } from "../application/experience-service";
import { Button } from "./ui/button";

function describe(update: AppUpdate): { title: string; detail: string } {
  const installed = `Lumen ${update.installed}`;
  switch (update.status) {
    case "idle":
      return { title: installed, detail: "Updates are checked automatically." };
    case "checking":
      return { title: installed, detail: "Checking for updates…" };
    case "current":
      return { title: installed, detail: "You’re up to date." };
    case "failed":
      return {
        title: "Couldn’t update Lumen",
        detail: `You still have ${installed}. Check your connection and try again.`,
      };
    case "downloading":
      return {
        title: `Downloading Lumen ${update.version}`,
        detail: "You can keep chatting while it downloads.",
      };
    case "ready":
      return {
        title: `Lumen ${update.version} is ready`,
        detail:
          "It installs when you quit. To update now, save any drafts and restart.",
      };
    case "restarting":
      return {
        title: "Restarting Lumen",
        detail: `Installing Lumen ${update.version}…`,
      };
    case "manual":
      return {
        title: `Lumen ${update.version} is available`,
        detail:
          update.format === "deb"
            ? `You have ${installed}. Use your package manager or download the new .deb.`
            : `You have ${installed}. Download the portable app, quit Lumen, then replace this copy.`,
      };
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
  const { title, detail } = describe(update);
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
    <section
      className="app-update"
      data-available={available !== null}
      data-density="compact"
      aria-label="Lumen updates"
    >
      <div role="status">
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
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
