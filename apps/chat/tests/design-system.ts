import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow } from "electron";

// Exercise actual Electron keyboard events, including the dialog's native
// Escape behavior, which a synthetic DOM event doesn't trigger.
export async function verifyDesignSystem(window: BrowserWindow) {
  const contents = window.webContents;
  async function until(expression: string, failure: string) {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      if (await contents.executeJavaScript(`Boolean(${expression})`)) return;
      await delay(30);
    }
    throw new Error(failure);
  }
  function press(keyCode: string) {
    contents.sendInputEvent({ type: "keyDown", keyCode });
    contents.sendInputEvent({ type: "keyUp", keyCode });
  }
  for (const width of [800, 350]) {
    window.setContentSize(width, 600);
    await until(
      `innerWidth === ${width} && document.querySelector("main")?.scrollWidth <= innerWidth`,
      "Design system overflow at " + width,
    );
  }
  await contents.executeJavaScript(`
    document.querySelector('[aria-label="Control density"] button:last-child').click();
    document.querySelector('[aria-label="Preview state"] button:last-child').click();
  `);
  await until(
    'document.querySelector("input[aria-invalid=true]") && document.querySelector("[role=alert]") && document.querySelector("input").offsetHeight === document.querySelector("[role=combobox]").offsetHeight',
    "Compact error controls are inconsistent",
  );
  await contents.executeJavaScript(
    `document.querySelector('[aria-label="Preview state"] button:nth-child(2)').click()`,
  );
  await until(
    'document.querySelector("[aria-busy=true]:disabled") && document.querySelector("[role=combobox]:disabled")',
    "Saving left controls active",
  );
  await contents.executeJavaScript(
    `document.querySelector('[aria-label="Preview state"] button:first-child').click()`,
  );
  await until(
    'document.querySelector("[role=combobox]:enabled")',
    "Controls did not recover after saving",
  );
  await contents.executeJavaScript(`
    const opener = document.querySelector('[aria-label="Open preview settings"]');
    opener.focus();
    opener.click()
  `);
  await until(
    'document.querySelector("dialog[open] [role=combobox]")?.checkVisibility()',
    "Dialog did not open",
  );
  await contents.executeJavaScript(
    `document.querySelector("dialog [role=combobox]").focus()`,
  );
  press("Down");
  await until(
    `document.activeElement.role === 'option' && document.querySelector("dialog [role=listbox]") !== null`,
    "Popup is outside its dialog",
  );
  press("Down");
  await until(
    'document.activeElement.textContent === "Weekdays"',
    "Arrow navigation failed",
  );
  press("Escape");
  await until(
    'document.activeElement.matches("dialog[open] [role=combobox]") && document.activeElement.ariaExpanded === "false" && document.activeElement.textContent === "Every day"',
    "Escape closed the dialog, committed a draft or lost focus",
  );
  press("Down");
  await until(
    'document.activeElement.role === "option"',
    "Menu did not reopen",
  );
  press("Down");
  await until(
    'document.activeElement.textContent === "Weekdays"',
    "Choice did not receive focus",
  );
  press("Enter");
  await until(
    'document.activeElement.matches("dialog [role=combobox]") && document.activeElement.textContent === "Weekdays"',
    "Keyboard choice was not committed",
  );
  press("Escape");
  await until(
    '!document.querySelector("dialog[open]") && document.activeElement.ariaLabel === "Open preview settings"',
    "Dialog did not restore focus",
  );
}
