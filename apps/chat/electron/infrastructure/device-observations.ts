import { net, powerMonitor, systemPreferences } from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import type {
  DeviceReading,
  HostContextService,
  TransferPreferences,
} from "../services/host-context-service.js";

const run = promisify(execFile);
const limits = {
  timeout: 3000,
  windowsHide: true,
  maxBuffer: 4096,
  encoding: "utf8",
} as const;
const unknownPreferences: TransferPreferences = {
  saver: "unknown",
  cost: "unknown",
};

export function sampleDevice(): DeviceReading {
  return {
    source:
      process.platform === "darwin" || process.platform === "win32"
        ? powerMonitor.isOnBatteryPower()
          ? "battery"
          : "external"
        : "unknown",
    link: net.isOnline() ? "available" : "offline",
  };
}

// Electron exposes power source separately from the OS energy saver setting.
// Fixed native queries only. No extension input or shell interpolation.
export async function readPreferences(): Promise<TransferPreferences> {
  try {
    if (process.platform === "darwin") {
      const { stdout } = await run(
        "/usr/bin/osascript",
        [
          "-l",
          "JavaScript",
          "-e",
          "ObjC.import('Foundation'); $.NSProcessInfo.processInfo.isLowPowerModeEnabled",
        ],
        limits,
      );
      return {
        saver:
          stdout.trim() === "true"
            ? "on"
            : stdout.trim() === "false"
              ? "off"
              : "unknown",
        cost: "unknown",
      };
    }
    if (process.platform === "win32" && process.env.SystemRoot) {
      const command = join(
        process.env.SystemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      );
      const { stdout } = await run(
        command,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `
        [Windows.System.Power.PowerManager,Windows.System.Power,ContentType=WindowsRuntime]::EnergySaverStatus.ToString()
        $profileInfo = [Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]::GetInternetConnectionProfile()
        if ($profileInfo) { $profileInfo.GetConnectionCost().NetworkCostType.ToString() }
      `,
        ],
        limits,
      );
      const [saver, cost] = stdout.trim().split(/\s+/);
      return {
        saver:
          saver === "On"
            ? "on"
            : saver === "Off" || saver === "Disabled"
              ? "off"
              : "unknown",
        cost:
          cost === "Fixed" || cost === "Variable"
            ? "metered"
            : cost === "Unrestricted"
              ? "unmetered"
              : "unknown",
      };
    }
  } catch {
    // Helpers can be absent or disabled by device policy.
    return unknownPreferences;
  }
  return unknownPreferences;
}

export function observeDevice(host: HostContextService) {
  const suspend = () => host.suspend();
  const resume = () => host.refresh(true);
  const refresh = () => host.refresh();
  const saverSubscription =
    process.platform === "darwin"
      ? systemPreferences.subscribeLocalNotification(
          "NSProcessInfoPowerStateDidChangeNotification",
          refresh,
        )
      : undefined;
  powerMonitor.on("suspend", suspend);
  powerMonitor.on("resume", resume);
  powerMonitor.on("on-ac", refresh);
  powerMonitor.on("on-battery", refresh);
  // No renderer events when all windows are closed. Recheck the local link
  // without sending probes or waking an external helper on each tick.
  // Windows has no Electron event for a change of network cost or saver mode.
  let ticks = 0;
  const poll = setInterval(() => {
    if (process.platform === "win32" && ++ticks === 4) {
      ticks = 0;
      refresh();
    } else host.refreshLink();
  }, 15000);
  return () => {
    clearInterval(poll);
    if (saverSubscription !== undefined)
      systemPreferences.unsubscribeLocalNotification(saverSubscription);
    powerMonitor.off("suspend", suspend);
    powerMonitor.off("resume", resume);
    powerMonitor.off("on-ac", refresh);
    powerMonitor.off("on-battery", refresh);
    host.destroy();
  };
}
