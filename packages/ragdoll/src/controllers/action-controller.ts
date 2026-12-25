import type { FacialAction } from "../types";
import {
  NO_HEAD_OFFSET,
  type ExpressionConfig,
  type HeadOffset,
} from "../models/ragdoll-geometry";
import { BODY_AT_REST, mixBodyPoses, type BodyPose } from "../models/body-pose";
import type { IHeadPoseController } from "./interfaces";
import { MAX_YAW } from "./head-pose-controller";
import { easeInOutCubic, easeOutCubic, smoothStep } from "../animation/easing";

type ExpressionAction = Extract<FacialAction, "wink" | "talk">;

interface ActionState {
  name: Exclude<FacialAction, "none">;
  elapsed: number;
  duration: number;
}

interface ReleasingActionState extends ActionState {
  name: ExpressionAction;
  releaseElapsed: number;
  releaseDuration: number;
}

// Three sweeps, slow enough for the head spring to follow.
const SHAKE_SWEEPS = 1.5;

/** How fast the body catches up with a gesture, per second. */
const BODY_FOLLOW_RATE = 14;

/** The pose the body moves toward at this moment of an action. */
function bodyTarget({ name, elapsed, duration }: ActionState): BodyPose {
  const progress = Math.min(1, elapsed / duration);
  const swell = Math.sin(Math.PI * progress) ** 2;
  switch (name) {
    case "wink":
      // Tip toward the winking eye and lift the hand on that side.
      return {
        ...BODY_AT_REST,
        lean: -0.045 * swell,
        rightArm: 0.6 * swell,
      };
    case "nod":
      return {
        lean: 0,
        dip: 5 * swell,
        leftArm: 0.16 * swell,
        rightArm: 0.16 * swell,
      };
    case "shake":
      // Twist with the head and swing the arms out for balance.
      return {
        ...BODY_AT_REST,
        lean: Math.sin(progress * SHAKE_SWEEPS * Math.PI * 2) * 0.06 * swell,
        leftArm: 0.22 * swell,
        rightArm: 0.22 * swell,
      };
    case "talk": {
      const presence = talkEnvelope(progress);
      const beat = (phase: number) =>
        0.12 + 0.2 * (1 + Math.sin(elapsed * 4.4 + phase));
      return {
        ...BODY_AT_REST,
        lean: Math.sin(elapsed * 2.2) * 0.025 * presence,
        leftArm: beat(0) * presence,
        rightArm: beat(2.3) * presence,
      };
    }
  }
}

/** Talking starts and stops softly instead of cutting in mid-word. */
function talkEnvelope(progress: number): number {
  return Math.min(
    1,
    smoothStep(progress / 0.12),
    smoothStep((1 - progress) / 0.15),
  );
}

/**
 * Unified action controller handling facial expressions, head gestures and the
 * body movement that goes with them
 */
export class ActionController {
  private actionState: ActionState | null = null;
  private releasingActions: ReleasingActionState[] = [];
  private readonly headOffset: HeadOffset = { ...NO_HEAD_OFFSET };
  private bodyPose: Readonly<BodyPose> = BODY_AT_REST;
  private readonly headPoseController: IHeadPoseController;

  constructor(headPoseController: IHeadPoseController) {
    this.headPoseController = headPoseController;
  }

  /**
   * Trigger an action
   */
  public triggerAction(
    action: Exclude<FacialAction, "none">,
    duration?: number,
  ): void {
    if (duration !== undefined && !Number.isFinite(duration)) {
      throw new Error("duration must be a finite number");
    }
    this.releaseActiveExpressionAction();
    if (this.actionState?.name === "shake" && action !== "shake") {
      this.headPoseController.lookForward(0.2);
    }

    this.actionState = {
      name: action,
      elapsed: 0,
      duration: Math.max(0.2, duration ?? 0.6),
    };
  }

  /**
   * Clear the active action
   */
  public clearAction(): void {
    if (!this.actionState) {
      return;
    }

    this.releaseActiveExpressionAction();
    if (this.actionState.name === "shake") {
      this.headPoseController.lookForward(0.2);
    }
    this.actionState = null;
  }

  /**
   * Update action state
   */
  public update(deltaTime: number): void {
    this.releasingActions = this.releasingActions
      .map((state) => ({
        ...state,
        releaseElapsed: state.releaseElapsed + deltaTime,
      }))
      .filter((state) => state.releaseElapsed < state.releaseDuration);

    if (this.headOffset.pitch && this.actionState?.name !== "nod") {
      this.headOffset.pitch *= Math.exp(-deltaTime * 22);
      if (this.headOffset.pitch < 0.0001) this.headOffset.pitch = 0;
    }
    if (this.actionState) this.actionState.elapsed += deltaTime;
    this.updateBodyPose(deltaTime);
    if (!this.actionState) return;
    if (this.actionState.name === "nod") {
      const progress = this.getActionProgress();
      this.headOffset.pitch =
        progress === 1 ? 0 : 0.32 * Math.sin(Math.PI * progress) ** 2;
    }

    // Handle shake animation (affects head pose)
    if (this.actionState.name === "shake") {
      if (this.actionState.elapsed >= this.actionState.duration) {
        // Shake complete, return to center
        this.actionState = null;
        this.headPoseController.lookForward(0.2);
      } else {
        // Oscillate with a zero-amplitude envelope at both ends so the head
        // never snaps into or out of a shake.
        const progress = this.actionState.elapsed / this.actionState.duration;
        const amplitude = 0.55;
        const envelope = Math.sin(Math.PI * progress);
        const yaw =
          Math.sin(progress * SHAKE_SWEEPS * Math.PI * 2) *
          amplitude *
          MAX_YAW *
          envelope;
        this.headPoseController.setTargetPose({ yaw }, 0.08);
      }
    } else if (this.actionState.elapsed >= this.actionState.duration) {
      // Other actions complete naturally
      this.actionState = null;
    }
  }

  // Keep nodding additive so finishing or interrupting one preserves the
  // commanded pose. Ease the offset back to zero on interruption.
  public getHeadOffset(): Readonly<HeadOffset> {
    return this.headOffset;
  }

  /** Body movement the current action adds, easing out when it ends. */
  public getBodyPose(): Readonly<BodyPose> {
    return this.bodyPose;
  }

  // Following the gesture, rather than copying it, keeps an interrupted or
  // replaced action from snapping the arms.
  private updateBodyPose(deltaTime: number): void {
    if (!this.actionState && this.bodyPose === BODY_AT_REST) return;
    const target = this.actionState
      ? bodyTarget(this.actionState)
      : BODY_AT_REST;
    const next = mixBodyPoses(
      this.bodyPose,
      target,
      1 - Math.exp(-deltaTime * BODY_FOLLOW_RATE),
    );
    const settled =
      !this.actionState &&
      Object.values(next).every((value) => Math.abs(value) < 0.0005);
    this.bodyPose = settled ? BODY_AT_REST : next;
  }

  /** Whether all active gestures, release tails, and body offsets are at rest. */
  public isSettled(): boolean {
    return (
      this.actionState === null &&
      this.releasingActions.length === 0 &&
      this.headOffset.yaw === 0 &&
      this.headOffset.pitch === 0 &&
      this.headOffset.roll === 0 &&
      this.bodyPose === BODY_AT_REST
    );
  }

  /**
   * Get the active action
   */
  public getActiveAction(): FacialAction | null {
    return this.actionState?.name ?? null;
  }

  /**
   * Check if currently talking
   */
  public isTalking(): boolean {
    return this.actionState?.name === "talk";
  }

  /**
   * Get action progress (0 to 1)
   */
  public getActionProgress(): number {
    if (!this.actionState) {
      return 0;
    }
    return Math.min(1, this.actionState.elapsed / this.actionState.duration);
  }

  /**
   * Get expression overlay for current action
   */
  public getExpressionOverlay(
    currentExpression: ExpressionConfig,
  ): Partial<ExpressionConfig> {
    const expressionStates: Array<{
      state: ActionState & { name: ExpressionAction };
      weight: number;
    }> = this.releasingActions.map((state) => ({
      state,
      weight: 1 - smoothStep(state.releaseElapsed / state.releaseDuration),
    }));

    const activeAction = this.actionState;
    if (activeAction && this.isExpressionAction(activeAction.name)) {
      expressionStates.push({
        state: { ...activeAction, name: activeAction.name },
        weight: 1,
      });
    }

    if (expressionStates.length === 0) {
      return {};
    }

    let winkAmount = 0;
    let hasWink = false;
    let talkShape: {
      openAmount: number;
      widthDelta: number;
    } | null = null;

    for (const { state, weight } of expressionStates) {
      const progress = Math.min(1, state.elapsed / state.duration);

      if (state.name === "wink") {
        hasWink = true;
        const curve =
          progress < 0.3
            ? easeOutCubic(progress / 0.3)
            : 1 - easeInOutCubic((progress - 0.3) / 0.7);
        winkAmount = Math.max(winkAmount, curve * weight);
        continue;
      }

      const baseFreq = 6;
      const variation = Math.sin(state.elapsed * 1.7) * 0.3;
      const cycle = Math.sin(state.elapsed * baseFreq + variation);
      const cycle2 = Math.sin(state.elapsed * baseFreq * 1.3);
      const envelope = talkEnvelope(progress);
      const openAmount =
        (Math.abs(cycle) * 0.7 + Math.abs(cycle2) * 0.3) * envelope * weight;
      const widthDelta = Math.sin(state.elapsed * 4) * 0.08 * envelope * weight;

      if (!talkShape || openAmount > talkShape.openAmount) {
        talkShape = { openAmount, widthDelta };
      }
    }

    const overlay: Partial<ExpressionConfig> = {};
    if (hasWink) {
      overlay.rightEye = {
        ...currentExpression.rightEye,
        openness: currentExpression.rightEye.openness * (1 - winkAmount),
      };
      overlay.cheekPuff = Math.min(
        1,
        currentExpression.cheekPuff + winkAmount * 0.2,
      );
    }

    if (talkShape) {
      overlay.mouth = {
        ...currentExpression.mouth,
        upperLipBottom:
          currentExpression.mouth.upperLipBottom + talkShape.openAmount * 1.5,
        lowerLipTop:
          currentExpression.mouth.lowerLipTop + talkShape.openAmount * 6,
        lowerLipBottom:
          currentExpression.mouth.lowerLipBottom + talkShape.openAmount * 6,
        width: currentExpression.mouth.width * (1 + talkShape.widthDelta),
      };
    }

    return overlay;
  }

  private releaseActiveExpressionAction(): void {
    if (!this.actionState || !this.isExpressionAction(this.actionState.name)) {
      return;
    }

    this.releasingActions.push({
      ...this.actionState,
      name: this.actionState.name,
      releaseElapsed: 0,
      releaseDuration: 0.12,
    });
  }

  private isExpressionAction(action: FacialAction): action is ExpressionAction {
    return action === "wink" || action === "talk";
  }
}
