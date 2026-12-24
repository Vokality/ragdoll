import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { RagdollCharacter } from "../../src/components/ragdoll-character.tsx";
import { getAllThemes, getTheme } from "../../src/themes/index.ts";
const root = createRoot(document.getElementById("root"));
const controllers = [];
const ready = (controller) => controllers.push(controller);
const reportError = (error) => {
  throw error;
};
const render = (variant, theme, still = false, idle = true) =>
  flushSync(() =>
    root.render(
      React.createElement(
        StrictMode,
        null,
        React.createElement(RagdollCharacter, {
          variant,
          still,
          idle,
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
try {
  render("human", "default");
  const human = controllers.at(-1),
    initialCalls = controllers.length;
  check(human, "Controller was not exposed");
  check(
    document.querySelectorAll("canvas").length === 1,
    "StrictMode leaked a canvas",
  );
  render("human", "robot");
  check(
    controllers.length === initialCalls,
    "Theme replacement recreated the controller",
  );
  check(human.getThemeId() === "robot", "Theme did not synchronize");
  const originalCanvas = document.querySelector("canvas");
  const firstFrame = originalCanvas.toDataURL();
  render("einstein", "default");
  check(
    document.querySelector("canvas") === originalCanvas,
    "Switching variants replaced the drawing surface",
  );
  check(
    originalCanvas.toDataURL() !== firstFrame &&
      originalCanvas
        .getContext("2d")
        .getImageData(0, 0, originalCanvas.width, originalCanvas.height)
        .data.some((value) => value !== 0),
    "New portrait was not painted before the next frame",
  );
  check(
    controllers.at(-1) !== human,
    "Variant replacement reused the old controller",
  );
  check(
    controllers.at(-1).getGeometry().variant.id === "einstein",
    "Variant did not synchronize",
  );
  check(
    document.querySelectorAll("canvas").length === 1,
    "Variant replacement leaked a canvas",
  );
  const host = document.getElementById("root");
  host.style.transform = "scale(0.2)";
  host.style.width = "240px";
  host.style.height = "200px";
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const canvas = host.querySelector("canvas");
  const ratio = Math.min(devicePixelRatio || 1, 2);
  check(
    canvas.width >= 240 * ratio && canvas.height >= 200 * ratio,
    "Portrait transform reduced the backing resolution",
  );
  host.style.transform = "none";
  check(
    canvas.width >= canvas.clientWidth * ratio,
    "Returning from miniature left a blurry portrait",
  );
  render("robot", "default", true);
  const thumbnail = host.querySelector("canvas");
  const before = thumbnail.toDataURL();
  const robot = controllers.at(-1);
  robot.triggerAction("talk", 1);
  const stillStart = performance.now();
  while (performance.now() - stillStart < 100) {
    await new Promise(requestAnimationFrame);
  }
  check(
    robot.getState().animation.actionProgress === 0 &&
      thumbnail.toDataURL() === before,
    "Still portrait advanced its controller",
  );
  render("robot", "alien", true);
  check(
    thumbnail.toDataURL() !== before,
    "Still portrait did not repaint after theme change",
  );
  const recolored = thumbnail.toDataURL();
  render("robot", "alien");
  // A fixed number of display frames may be shorter than one simulation step.
  const deadline = performance.now() + 3000;
  while (
    performance.now() < deadline &&
    robot.getState().animation.actionProgress < 0.2
  ) {
    await new Promise(requestAnimationFrame);
  }
  check(
    robot.getState().animation.actionProgress >= 0.2 &&
      thumbnail.toDataURL() !== recolored,
    "Animation did not resume",
  );
  // With idle motion off, a settled portrait has nothing new to paint.
  render("robot", "alien", false, false);
  const settled = document.querySelector("canvas").getContext("2d");
  const clear = settled.clearRect;
  let painted = 0;
  settled.clearRect = (...args) => {
    painted++;
    clear.apply(settled, args);
  };
  const frames = async (ms) => {
    const start = performance.now();
    painted = 0;
    while (performance.now() - start < ms)
      await new Promise(requestAnimationFrame);
  };
  await frames(2500);
  await frames(300);
  check(painted === 0, `A settled portrait painted ${painted} equal frames`);
  controllers.at(-1).triggerAction("wink", 0.3);
  await frames(300);
  check(painted > 0, "A settled portrait ignored a new gesture");
  delete settled.clearRect;
  const sharpness = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  const crisp = document.querySelector("canvas");
  Object.defineProperty(window, "devicePixelRatio", {
    configurable: true,
    value: ratio === 2 ? 1 : 2,
  });
  await frames(100);
  check(
    crisp.width === Math.ceil(crisp.clientWidth * (ratio === 2 ? 1 : 2)),
    "Moving to another display kept the old resolution",
  );
  if (sharpness) Object.defineProperty(window, "devicePixelRatio", sharpness);
  else delete window.devicePixelRatio;
  // The tail once kept its orange when a theme recoloured the rest of the fur.
  const orangeFur = (theme) => {
    render("red-panda", theme, true);
    const canvas = document.querySelector("canvas");
    const { data } = canvas
      .getContext("2d")
      .getImageData(0, 0, canvas.width, canvas.height);
    const matches = (at, color) =>
      color.every((value, index) => Math.abs(data[at + index] - value) < 8);
    let count = 0;
    for (let at = 0; at < data.length; at += 4)
      if (matches(at, [249, 134, 63]) || matches(at, [250, 117, 56])) count++;
    return count;
  };
  check(orangeFur("default") > 100, "Red panda lost its default fur");
  for (const { id } of getAllThemes().filter(({ id }) => id !== "default"))
    check(orangeFur(id) === 0, `Red panda keeps orange fur in ${id}`);
  root.unmount();
  check(
    document.querySelectorAll("canvas").length === 0,
    "Unmount leaked a canvas",
  );
  document.getElementById("result").textContent =
    "PASS: StrictMode, theme update, variant replacement, transformed resizing, still preview, animation resume, settled frames, display changes, themed fur and unmount";
} catch (error) {
  document.getElementById("result").textContent = `FAIL: ${error.message}`;
  throw error;
}
