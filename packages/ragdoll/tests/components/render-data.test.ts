import { afterEach, describe, expect, it } from "bun:test";
import { CharacterController } from "../../src/controllers/character-controller";
import {
  applyIdleToExpression,
  computeRenderData,
} from "../../src/components/render-data";

function createController(options?: { themeId?: string; variantId?: string }) {
  return new CharacterController({
    themeId: options?.themeId ?? "default",
    variantId: options?.variantId ?? "human",
    onEventSubscriberError: () => undefined,
  });
}

describe("computeRenderData", () => {
  const controllers: CharacterController[] = [];

  afterEach(() => {
    for (const controller of controllers) {
      controller.destroy();
    }
    controllers.length = 0;
  });

  function tracked(controller: CharacterController): CharacterController {
    controllers.push(controller);
    return controller;
  }

  it("applies idle blink and pupil offset to both eyes", () => {
    const controller = tracked(createController());
    const expression = applyIdleToExpression(
      controller.getExpressionWithAction(),
      1,
      2,
      -1,
    );
    expect(expression.leftEye.openness).toBe(0);
    expect(expression.rightEye.openness).toBe(0);
    expect(expression.leftEye.pupilOffset.x).toBe(2);
    expect(expression.rightEye.pupilOffset.y).toBe(-1);
  });

  it("includes themed geometry for moods, actions, and variants", () => {
    const human = tracked(createController({ themeId: "monochrome" }));
    human.setMood("smile", 0.05);
    human.update(1);
    const smile = computeRenderData(human);
    expect(smile.currentTheme.id).toBe("monochrome");
    expect(smile.appearance.mustacheStyle).toBe("none");
    expect(smile.expression.mouth.cornerPull).toBeGreaterThan(0);
    expect(Number.isFinite(smile.yaw)).toBe(true);
    expect(Number.isFinite(smile.pitch)).toBe(true);
    expect(Math.abs(smile.yaw)).toBeLessThan(0.05);
    expect(Math.abs(smile.pitch)).toBeLessThan(0.05);

    human.triggerAction("wink", 0.7);
    human.update(0.15);
    const wink = computeRenderData(human);
    expect(wink.expression.rightEye.openness).toBeLessThan(
      wink.expression.leftEye.openness,
    );

    human.clearAction();
    human.setMood("laugh", 0.05);
    human.triggerAction("talk", 1);
    human.update(0.2);
    const talk = computeRenderData(human);
    expect(
      talk.expression.mouth.lowerLipTop - talk.expression.mouth.upperLipBottom,
    ).toBeGreaterThan(1);

    const einstein = tracked(
      createController({ themeId: "alien", variantId: "einstein" }),
    );
    const einsteinData = computeRenderData(einstein);
    expect(einsteinData.currentTheme.id).toBe("alien");
    expect(einsteinData.appearance.outfit).toBe("lab-coat");
    expect(einsteinData.appearance.hairStyle).not.toBe(
      smile.appearance.hairStyle,
    );
    expect(einsteinData.dims.headHeight).toBeGreaterThan(smile.dims.headHeight);

    const robot = tracked(createController({ themeId: "robot" }));
    robot.setHeadPose({ yaw: 0.25, pitch: -0.1 }, 0.2);
    for (let i = 0; i < 40; i += 1) {
      robot.update(0.05);
    }
    const pose = computeRenderData(robot);
    expect(pose.currentTheme.id).toBe("robot");
    expect(pose.yaw).toBeGreaterThan(0.1);
    expect(pose.pitch).toBeLessThan(-0.05);
    expect(pose.currentTheme.colors.skin.mid).not.toBe(
      einsteinData.currentTheme.colors.skin.mid,
    );
  });

  it("advances idle blink over a few seconds of updates", () => {
    const controller = tracked(createController({ themeId: "monochrome" }));
    let blinked = false;
    for (let i = 0; i < 160; i += 1) {
      controller.update(0.05);
      if (computeRenderData(controller).expression.leftEye.openness < 0.4) {
        blinked = true;
        break;
      }
    }
    expect(blinked).toBe(true);
  });

  it("adds the mood's head drift to the commanded pose without changing the reported state", () => {
    const controller = tracked(createController());
    controller.setIdleEnabled(false);
    controller.setHeadPose({ yaw: 0.2 });
    for (let i = 0; i < 600; i++) controller.update(1 / 60);
    const before = computeRenderData(controller);
    expect(before.yaw).toBeCloseTo(0.2);
    expect(before.headRoll).toBe(0);

    controller.setMood("thinking", 0);
    controller.update(0.05);
    const drift = controller.getMoodHeadOffset();
    const data = computeRenderData(controller);

    expect(drift.yaw).toBeGreaterThan(0);
    expect(data.yaw).toBeCloseTo(0.2 + drift.yaw);
    expect(data.pitch).toBeCloseTo(drift.pitch);
    expect(data.headRoll).toBeCloseTo(drift.roll);
    expect(controller.getState().headPose.yaw).toBeCloseTo(0.2);
  });

  it("moves the body with each gesture and returns it to rest", () => {
    const controller = tracked(createController());
    controller.setIdleEnabled(false);
    const play = (action: "wink" | "talk" | "nod" | "shake") => {
      controller.triggerAction(action, 1);
      const bodies = Array.from({ length: 60 }, () => {
        controller.update(1 / 60);
        return computeRenderData(controller).body;
      });
      for (let i = 0; i < 90; i++) controller.update(1 / 60);
      const { body } = computeRenderData(controller);
      for (const value of Object.values(body)) expect(value).toBeCloseTo(0, 3);
      return bodies;
    };
    const wink = play("wink");
    // The right eye winks, on the viewer's left.
    expect(Math.min(...wink.map((body) => body.lean))).toBeLessThan(-0.02);
    expect(Math.max(...wink.map((body) => body.rightArm))).toBeGreaterThan(0.4);
    expect(Math.max(...wink.map((body) => body.leftArm))).toBeCloseTo(0);

    const talk = play("talk");
    for (const arm of ["leftArm", "rightArm"] as const) {
      expect(Math.max(...talk.map((body) => body[arm]))).toBeGreaterThan(0.25);
    }
    expect(Math.max(...play("nod").map((body) => body.dip))).toBeGreaterThan(3);
    const shake = play("shake").map((body) => body.lean);
    expect(Math.min(...shake)).toBeLessThan(-0.015);
    expect(Math.max(...shake)).toBeGreaterThan(0.015);
  });

  it("tips the torso toward a turned head, within the canvas limit", () => {
    const controller = tracked(createController());
    controller.setIdleEnabled(false);
    controller.setHeadPose({ yaw: 0.5 }, 0.1);
    for (let i = 0; i < 60; i++) controller.update(1 / 60);
    expect(computeRenderData(controller).body.lean).toBeGreaterThan(0.01);

    controller.setIdleEnabled(true);
    for (let i = 0; i < 1200; i++) {
      if (i % 60 === 0) controller.triggerAction("wink", 1);
      controller.update(1 / 60);
      expect(Math.abs(computeRenderData(controller).body.lean)).toBeLessThan(
        0.037,
      );
    }
  });

  it("shows a shake in both directions after the head spring is applied", () => {
    const controller = tracked(createController());
    controller.setIdleEnabled(false);
    controller.triggerAction("shake");
    const turns = Array.from({ length: 36 }, () => {
      controller.update(1 / 60);
      return computeRenderData(controller).yaw;
    });
    expect(Math.min(...turns)).toBeLessThan(-0.1);
    expect(Math.max(...turns)).toBeGreaterThan(0.1);
  });

  it("nods over the commanded pose, then returns to it even if interrupted", () => {
    const controller = tracked(createController());
    controller.setIdleEnabled(false);
    controller.setHeadPose({ pitch: -0.1, yaw: 0.2 }, 0.1);
    for (let i = 0; i < 40; i++) controller.update(0.05);
    for (const interrupt of [false, true]) {
      controller.triggerAction("nod", 1);
      controller.update(0.5);
      expect(computeRenderData(controller).pitch).toBeGreaterThan(0.15);
      expect(controller.getState().headPose.pitch).toBeCloseTo(-0.1);
      if (interrupt) controller.clearAction();
      controller.update(0.5);
      expect(computeRenderData(controller).pitch).toBeCloseTo(-0.1);
      expect(computeRenderData(controller).yaw).toBeCloseTo(0.2);
      expect(controller.getState().action).toBeNull();
    }
  });
});
