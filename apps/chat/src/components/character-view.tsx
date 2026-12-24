import { Button } from "./ui/button";
import type { HostPresentation } from "../../shared/host-presentation";
import type {
  CharacterThemeId,
  CharacterVariantId,
} from "../../shared/character";
import type { ExperienceService } from "../application/experience-service";
import { ActivityIndicator } from "./tool-activity";
import { Sky } from "./sky";
import { memo, useCallback, useRef, useEffect } from "react";
import {
  RagdollCharacter,
  CharacterController,
  getTheme,
} from "@vokality/ragdoll";
import {
  PanelMotion,
  InlineSlotPanel,
  RenderBoundary,
  type ExtensionUISlot,
} from "@vokality/ragdoll-extensions/ui";
import {
  ConversationBubbles,
  type ConversationBubblesProps,
} from "./conversation-bubbles";

interface CharacterStageProps {
  motion?: HostPresentation["motion"];
  watchActivity: ExperienceService["watchActivity"];
  activeSlot: ExtensionUISlot | null;
  onClosePanel: () => void;
  themeId: CharacterThemeId;
  variantId: CharacterVariantId;
  onControllerReady: (controller: CharacterController) => void;
  onEventSubscriberError: (error: unknown) => void;
}

interface CharacterViewProps extends CharacterStageProps {
  conversation: ConversationBubblesProps;
}

export function CharacterView({ conversation, ...stage }: CharacterViewProps) {
  const { motion } = stage;
  return (
    <div className="chat-content">
      <CharacterStage {...stage} />
      <PanelMotion value={motion !== "paused" && motion !== "reduced"}>
        <ConversationBubbles {...conversation} />
      </PanelMotion>
    </div>
  );
}

const CharacterStage = memo(function CharacterStage({
  watchActivity,
  motion = "full",
  activeSlot,
  onClosePanel,
  themeId,
  variantId,
  onControllerReady,
  onEventSubscriberError,
}: CharacterStageProps) {
  const theme = getTheme(themeId);
  const portrait = useRef<CharacterController | null>(null);
  const nextGesture = useRef<"wink" | "nod">("wink");

  // Only react to a newly earned result while the card is on screen.
  useEffect(() => {
    if (!activeSlot) return;
    const { state } = activeSlot;
    const outcome = () => {
      const { panel, visible } = state.getState();
      if (!visible) return undefined;
      if (panel.type === "grid" || panel.type === "cards")
        return panel.result?.status === "success" ? "earned" : undefined;
      return panel.status?.tone;
    };
    let previous = outcome();
    return state.subscribe(() => {
      const current = outcome();
      const earned =
        (current === "earned" && previous !== "earned") ||
        (current === "success" && previous === "active");
      previous = current;
      const controller = portrait.current;
      if (
        !earned ||
        motion !== "full" ||
        !controller ||
        matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        return;
      const { mood, action } = controller.getState();
      if (!action && (mood === "neutral" || mood === "smile"))
        controller.triggerAction("nod", 0.65);
    });
  }, [activeSlot, motion]);

  const handleControllerReady = useCallback(
    (ctrl: CharacterController) => {
      portrait.current = ctrl;
      onControllerReady(ctrl);
    },
    [onControllerReady],
  );

  return (
    <div className="character-stage" data-panel-open={activeSlot !== null}>
      <Sky />
      <ActivityIndicator
        subscribe={watchActivity}
        reportError={onEventSubscriberError}
      />
      <div className="character-extension-card" aria-hidden={!activeSlot}>
        {activeSlot && (
          <PanelMotion value={motion === "full" || motion === "quiet"}>
            <InlineSlotPanel
              resizable
              key={activeSlot.id}
              slot={activeSlot}
              onClose={onClosePanel}
            />
          </PanelMotion>
        )}
      </div>
      <div className="character-portrait">
        {/* The conversation still works without a portrait. */}
        <RenderBoundary resetOn={variantId} fallback={null}>
          <RagdollCharacter
            still={motion === "paused"}
            idle={motion === "full"}
            onControllerReady={handleControllerReady}
            onEventSubscriberError={onEventSubscriberError}
            theme={theme}
            variant={variantId}
          />
        </RenderBoundary>
        {!activeSlot && (
          <Button
            className="character-greeting"
            variant="plain"
            aria-label="Say hi to Lumen"
            title="Say hi to Lumen"
            onClick={() => {
              portrait.current?.triggerAction(nextGesture.current, 0.8);
              nextGesture.current =
                nextGesture.current === "wink" ? "nod" : "wink";
            }}
          />
        )}
      </div>
    </div>
  );
});
