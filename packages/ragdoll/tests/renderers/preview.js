import { createElement } from "react";
import { createRoot } from "react-dom/client";
import {
  RagdollCharacter,
  builtInVariants,
  getAllThemes,
  getTheme,
} from "../../src/index.ts";

const theme = document.getElementById("theme");
const mood = document.getElementById("mood");
const controllers = new Map();
for (const item of getAllThemes()) theme.add(new Option(item.name, item.id));
for (const name of [
  "smile",
  "neutral",
  "laugh",
  "thinking",
  "surprise",
  "confusion",
  "sad",
  "angry",
  "frown",
]) {
  mood.add(new Option(name[0].toUpperCase() + name.slice(1), name));
}
const views = builtInVariants.map(({ id, name }) => {
  const article = document.createElement("article");
  const stage = document.createElement("div");
  stage.className = "stage";
  const label = document.createElement("h2");
  label.textContent = name;
  article.append(stage, label);
  document.getElementById("views").append(article);
  const root = createRoot(stage);
  const ready = (controller) => {
    controllers.set(id, controller);
    controller.setMood(mood.value, 0.2);
  };
  return () =>
    root.render(
      createElement(RagdollCharacter, {
        theme: getTheme(theme.value),
        variant: id,
        onControllerReady: ready,
        onEventSubscriberError: console.error,
      }),
    );
});
theme.onchange = () => views.forEach((render) => render());
theme.onchange();
mood.onchange = () =>
  controllers.forEach((controller) => controller.setMood(mood.value, 0.3));
for (const action of ["wink", "talk", "nod", "shake"]) {
  const button = document.createElement("button");
  button.textContent = action[0].toUpperCase() + action.slice(1);
  button.onclick = () =>
    controllers.forEach((controller) =>
      controller.triggerAction(action, action === "talk" ? 2 : 0.8),
    );
  document.querySelector("footer").append(button);
}
