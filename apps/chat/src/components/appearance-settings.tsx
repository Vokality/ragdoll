import { Sky } from "./sky";
import type {
  CharacterThemeId,
  CharacterVariantId,
} from "../../shared/character";
import { useCallback, useRef, useState } from "react";
import {
  builtInVariants,
  getTheme,
  RagdollCharacter,
  type CharacterController,
} from "@vokality/ragdoll";
import { Button } from "./ui/button";
import { Icon } from "./ui/icons";

export interface AppearanceSettingsProps {
  currentTheme: CharacterThemeId;
  currentVariant: CharacterVariantId;
  onThemeChange: (theme: CharacterThemeId) => Promise<boolean>;
  onVariantChange: (variant: CharacterVariantId) => Promise<boolean>;
}

const palettes = [
  { id: "default", name: "Original" },
  { id: "robot", name: "Silver" },
  { id: "alien", name: "Alien" },
  { id: "monochrome", name: "Mono" },
] as const satisfies readonly { id: CharacterThemeId; name: string }[];

const gestures = ["wink", "talk", "nod", "shake"] as const;

export function AppearanceSettings({
  currentTheme,
  currentVariant,
  onThemeChange,
  onVariantChange,
}: AppearanceSettingsProps) {
  const preview = useRef<CharacterController | null>(null);
  const ready = useCallback((controller: CharacterController) => {
    preview.current = controller;
    controller.setMood("smile", 0.2);
  }, []);
  const [save, setSave] = useState<"idle" | "pending" | "failed">("idle");
  const pending = save === "pending";
  const theme = getTheme(currentTheme);
  const select = async (persist: () => Promise<boolean>) => {
    if (pending) return;
    setSave("pending");
    setSave((await persist()) ? "idle" : "failed");
  };

  return (
    <div className="appearance">
      <div className="appearance-preview">
        <div className="appearance-stage">
          <Sky />
          <RagdollCharacter
            theme={theme}
            variant={currentVariant}
            onControllerReady={ready}
            onEventSubscriberError={console.error}
          />
          <div role="status" className="appearance-status" data-save={save}>
            {pending && "Saving appearance…"}
            {save === "failed" && "Couldn’t save. Select again to retry."}
          </div>
        </div>
        <div
          className="appearance-actions"
          role="group"
          aria-label="Preview actions"
        >
          {gestures.map((action) => (
            <Button
              variant="plain"
              key={action}
              onClick={() =>
                preview.current?.triggerAction(
                  action,
                  action === "talk" ? 2 : 0.8,
                )
              }
            >
              {action}
            </Button>
          ))}
        </div>
      </div>
      <fieldset>
        <legend>Character</legend>
        <div className="appearance-cast">
          {builtInVariants.map(({ id, name, description }) => (
            <Button
              key={id}
              variant="plain"
              aria-label={name}
              title={description}
              className="option-card"
              aria-pressed={currentVariant === id}
              aria-disabled={pending}
              onClick={() => {
                if (currentVariant !== id)
                  void select(() => onVariantChange(id));
              }}
            >
              <span className="appearance-thumbnail" aria-hidden="true">
                <RagdollCharacter
                  still
                  variant={id}
                  theme={theme}
                  onEventSubscriberError={console.error}
                />
              </span>
              {name}
              {currentVariant === id && <Icon name="success" size={15} />}
            </Button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Color theme</legend>
        <div className="appearance-themes">
          {palettes.map(({ id, name }) => (
            <Button
              key={id}
              variant="plain"
              className="option-card"
              aria-pressed={currentTheme === id}
              aria-disabled={pending}
              onClick={() => {
                if (currentTheme !== id) void select(() => onThemeChange(id));
              }}
            >
              <span
                aria-hidden="true"
                className="appearance-swatch"
                data-palette={id}
              />
              {name}
              {currentTheme === id && <Icon name="success" size={15} />}
            </Button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
