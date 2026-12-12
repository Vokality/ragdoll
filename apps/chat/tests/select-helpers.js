import { act } from "react";

export async function chooseOption(trigger, label) {
  await act(async () => trigger.click());
  const list = document.getElementById(trigger.getAttribute("aria-controls"));
  const item = [...(list?.querySelectorAll('[role="option"]') ?? [])].find(
    (element) => element.textContent === label,
  );
  if (!item) throw new Error("Missing option " + label);
  await act(async () => item.click());
}
