import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { builtInVariants } from "../../src/variants/index.ts";
import { RagdollCharacter } from "../../src/components/ragdoll-character.tsx";
import { computeRenderData } from "../../src/components/render-data.ts";
import { CharacterScene } from "../../src/renderers/canvas/character-scene.ts";
import { getTheme } from "../../src/themes/index.ts";

const root = createRoot(document.getElementById("root"));
let controller;
const ready = (value) => {
  controller = value;
  controller.setIdleEnabled(false);
};
const reportError = (error) => {
  throw error;
};
const render = (variant, theme) =>
  flushSync(() =>
    root.render(
      React.createElement(
        StrictMode,
        null,
        React.createElement(RagdollCharacter, {
          variant,
          theme: getTheme(theme),
          onControllerReady: ready,
          onEventSubscriberError: reportError,
        }),
      ),
    ),
  );
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const nearly = (actual, expected, epsilon = 0.02) =>
  Math.abs(actual - expected) <= epsilon;
const waitFrame = () =>
  new Promise((resolve) => requestAnimationFrame(resolve));
const waitFor = async (predicate, message) => {
  const deadline = performance.now() + 8000;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await waitFrame();
  }
  throw new Error(message);
};
const waitSettled = async (target, minDuration = 0) => {
  const startedAt = performance.now();
  let previous;
  await waitFor(() => {
    const mixed = target.getMixedExpression();
    const sample = [
      mixed.mouth.cornerPull,
      mixed.leftEye.pupilOffset.x,
      mixed.leftEye.pupilOffset.y,
    ]
      .map((value) => value.toFixed(5))
      .join(",");
    const elapsed = (performance.now() - startedAt) / 1000;
    const stable = previous !== undefined && sample === previous;
    previous = sample;
    return elapsed >= minDuration && stable;
  }, `expression did not settle after ${minDuration}s`);
  return target.getMixedExpression();
};

try {
  render("human", "default");
  check(controller, "Controller was not exposed");
  check(document.querySelector("canvas"), "Character did not mount a canvas");
  // Compare regions from the same canvas rather than storing a platform-
  // specific reference image. Use a fixed pose so idle motion cannot pass.
  const canvas = document.createElement("canvas");
  canvas.width = 260;
  canvas.height = 280;
  const scene = new CharacterScene(canvas);
  const pixels = (x, y, w, h) =>
    canvas.getContext("2d").getImageData(x, y, w, h).data;
  // Require a visible area to change, ignoring antialiasing at the edges.
  const changed = (before, after) => {
    let count = 0;
    for (let i = 0; i < before.length; i += 4) {
      if (
        Math.abs(before[i] - after[i]) +
          Math.abs(before[i + 1] - after[i + 1]) +
          Math.abs(before[i + 2] - after[i + 2]) >
        100
      )
        count++;
    }
    return count > 40;
  };
  const portraits = new Set();
  for (const { id } of builtInVariants) {
    render(id, "default");
    const frame = computeRenderData(controller);
    scene.draw(frame);
    portraits.add(canvas.toDataURL());
    controller.setTheme("alien");
    scene.draw(computeRenderData(controller));
    check(
      !portraits.has(canvas.toDataURL()),
      id + " ignores the alien palette",
    );
    controller.setTheme("default");
    scene.draw(frame);
    const right = pixels(84, 114, 28, 22);
    const left = pixels(148, 114, 28, 22);
    const mouth = pixels(110, 142, 40, 30);
    // Hold the body still, so only the face and head can change these regions.
    const drawFaceOnly = () =>
      scene.draw({ ...computeRenderData(controller), body: frame.body });
    controller.triggerAction("wink", 1);
    controller.update(0.3);
    drawFaceOnly();
    check(changed(right, pixels(84, 114, 28, 22)), id + " did not wink");
    check(!changed(left, pixels(148, 114, 28, 22)), id + " closed both eyes");
    controller.triggerAction("talk", 1);
    controller.update(0.25);
    drawFaceOnly();
    check(changed(mouth, pixels(110, 142, 40, 30)), id + " did not speak");
    controller.triggerAction("nod", 1);
    controller.update(0.5);
    drawFaceOnly();
    check(changed(left, pixels(148, 114, 28, 22)), id + " did not nod");

    // Pose the body directly so the face cannot account for the difference.
    const atRest = { lean: 0, dip: 0, leftArm: 0, rightArm: 0 };
    const pose = (body) => {
      scene.draw({ ...frame, body: { ...atRest, ...body } });
      return { left: pixels(162, 196, 46, 40), right: pixels(52, 196, 46, 40) };
    };
    const rest = pose({});
    const leftArm = pose({ leftArm: 0.5 });
    check(changed(rest.left, leftArm.left), id + " did not lift the left arm");
    check(!changed(rest.right, leftArm.right), id + " lifted both arms");
    const rightArm = pose({ rightArm: 0.5 });
    check(
      changed(rest.right, rightArm.right),
      id + " did not lift the right arm",
    );
    check(!changed(rest.left, rightArm.left), id + " lifted both arms");
    const shoes = () => pixels(80, 246, 100, 16);
    pose({ lean: -0.036 });
    const planted = shoes();
    const tipped = pose({ lean: 0.036 });
    check(changed(rest.left, tipped.left), id + " did not tip its body");
    if (id !== "robot")
      check(!changed(planted, shoes()), id + " slid its feet while swaying");

    // The furthest a turned head, a full breath and the lean limit from
    // render-data.test.ts can push the body together.
    for (const yaw of [-Math.PI, 0, Math.PI]) {
      controller.setHeadPose({ yaw }, 0.1);
      for (let i = 0; i < 60; i++) controller.update(1 / 60);
      const turned = computeRenderData(controller);
      for (const lean of [-0.037, 0.037]) {
        scene.draw({
          ...turned,
          breathingOffsetY: -0.02 * turned.dims.headHeight * 0.25,
          breathingScale: 1.008,
          body: { lean, dip: 0, leftArm: 0.7, rightArm: 0.7 },
        });
        const edges = [
          pixels(0, 0, 1, 280),
          pixels(259, 0, 1, 280),
          pixels(0, 0, 260, 1),
          pixels(0, 279, 260, 1),
        ];
        check(
          edges.every((edge) =>
            edge.every((value, index) => index % 4 !== 3 || value < 8),
          ),
          id + " moved past the edge of the canvas",
        );
      }
    }
    controller.setHeadPose({ yaw: 0 }, 0.1);
  }
  check(portraits.size === 5, "Expected five different illustrations");
  render("human", "default");
  controller.setMood("neutral", 0);
  await waitSettled(controller, 0.05);

  controller.setExpression({ smile: 0.5, gazeX: 0.6, gazeY: 0.2 }, 0);
  const halfSmile = await waitSettled(controller);
  check(
    nearly(halfSmile.mouth.cornerPull, 0.5),
    `half smile cornerPull was ${halfSmile.mouth.cornerPull}, expected ≈ 0.5`,
  );
  check(
    halfSmile.leftEye.pupilOffset.x < 0,
    `gazeX 0.6 pupilOffset.x was ${halfSmile.leftEye.pupilOffset.x}, expected < 0`,
  );

  controller.setExpression({ gazeX: 1 }, 0);
  await waitSettled(controller);
  const gazeData = computeRenderData(controller);
  check(
    nearly(gazeData.expression.leftEye.pupilOffset.x, -4),
    `gazeX +1 render pupilOffset.x was ${gazeData.expression.leftEye.pupilOffset.x}, expected ≈ -4`,
  );
  // Measure the horizontal center of the dark eye against the face.
  const center = () => {
    const region = pixels(76, 111, 44, 28);
    let count = 0,
      total = 0;
    for (let i = 0; i < region.length; i += 4) {
      if (region[i] < 90 && region[i + 3] > 200) {
        count++;
        total += (i / 4) % 44;
      }
    }
    return total / count;
  };
  scene.draw(structuredClone(gazeData));
  const rightward = center();
  gazeData.expression.rightEye.pupilOffset.x = 0;
  scene.draw(structuredClone(gazeData));
  check(
    rightward < center() - 2,
    "Positive gaze must move toward the viewer's left",
  );

  controller.triggerAction("wink");
  await waitFor(() => {
    const withAction = controller.getExpressionWithAction();
    return withAction.rightEye.openness < withAction.leftEye.openness - 0.05;
  }, "wink did not close the right eye more than the left");

  controller.setMood("sad", 0);
  const sad = await waitSettled(controller, 0.05);
  check(
    sad.leftEye.pupilOffset.x < 0,
    `sticky gaze pupilOffset.x was ${sad.leftEye.pupilOffset.x} after sad`,
  );
  check(
    sad.mouth.cornerPull < 0 && !nearly(sad.mouth.cornerPull, 0.5),
    `sad cornerPull was ${sad.mouth.cornerPull}, expected negative (not leftover 0.5)`,
  );

  root.unmount();
  document.getElementById("result").textContent =
    "PASS: five portraits wink, talk and nod, lift each arm, sway with planted feet and stay inside the canvas, half smile, gaze to character's right, wink overlay, sticky gaze after sad";
} catch (error) {
  document.getElementById("result").textContent = `FAIL: ${error.message}`;
  throw error;
}
