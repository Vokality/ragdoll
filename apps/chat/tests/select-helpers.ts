import { act } from "react";

export async function chooseOption(
  trigger: HTMLElement | null | undefined,
  label: string,
): Promise<void> {
  if (!trigger) throw new Error(`Missing select trigger for ${label}`);
  await act(async () => trigger.click());
  const controlsId = trigger.getAttribute("aria-controls");
  const list = controlsId ? document.getElementById(controlsId) : null;
  const item = [
    ...(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? []),
  ].find((element) => element.textContent === label);
  if (!item) throw new Error(`Missing option ${label}`);
  await act(async () => item.click());
}
