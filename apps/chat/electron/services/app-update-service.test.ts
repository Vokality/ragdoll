import { expect, it } from "bun:test";
import type { AppUpdate } from "../../shared/app-update.js";
import {
  AppUpdateService,
  updateMode,
  type UpdateClient,
} from "./app-update-service.js";
import { QuitCoordinator } from "./quit-coordinator.js";

function fixture(mode: "automatic" | "portable" | "deb" = "automatic") {
  const calls: string[] = [];
  const client: UpdateClient = {
    check: async () => {
      calls.push("check");
      return "2.0.0";
    },
    download: async () => {
      calls.push("download");
    },
    install: () => {
      calls.push("install");
    },
    openReleases: async () => {
      calls.push("open");
    },
    quit: () => {
      calls.push("quit");
    },
  };
  const service = new AppUpdateService("1.0.0", mode, client);
  const states: AppUpdate[] = [];
  let tick = () => {};
  const start = () =>
    service.start(
      {
        setInterval(callback, ms) {
          expect(ms).toBe(6 * 60 * 60 * 1000);
          tick = callback;
        },
      },
      (state) => states.push(state),
    );
  return { client, service, calls, states, start, tick: () => tick() };
}

it("only installs updates for packaged apps that can replace themselves", () => {
  expect(updateMode(false, "darwin", {})).toBeUndefined();
  expect(updateMode(false, "win32", {})).toBeUndefined();
  expect(updateMode(true, "darwin", {})).toBe("automatic");
  expect(updateMode(true, "win32", {})).toBe("automatic");
  expect(
    updateMode(true, "win32", { PORTABLE_EXECUTABLE_FILE: "Lumen.exe" }),
  ).toBe("portable");
  expect(updateMode(true, "linux", { APPIMAGE: "/apps/Lumen.AppImage" })).toBe(
    "automatic",
  );
  expect(updateMode(true, "linux", {})).toBe("deb");
  expect(updateMode(true, "freebsd", {})).toBeUndefined();
});

it("checks on launch and again later, with one download and no forced restart", async () => {
  const { service, client, calls, states, start, tick } = fixture();
  const transfer = Promise.withResolvers<void>();
  client.check = async () => {
    calls.push("check");
    return calls.length === 1 ? null : "2.0.0";
  };
  client.download = () => {
    calls.push("download");
    return transfer.promise;
  };
  start();
  await service.check();
  expect(service.snapshot.status).toBe("current");
  tick();
  await service.check();
  expect(service.snapshot.status).toBe("downloading");
  tick();
  await service.apply("2.0.0");
  expect(calls).toEqual(["check", "check", "download"]);
  transfer.resolve();
  await transfer.promise;
  expect(service.snapshot).toEqual({
    status: "ready",
    installed: "1.0.0",
    version: "2.0.0",
  });
  tick();
  await service.apply("1.5.0");
  expect(calls).toEqual(["check", "check", "download"]);
  expect(states.map((state) => state.status)).toEqual([
    "checking",
    "current",
    "checking",
    "downloading",
    "ready",
  ]);
  service.stop();
  service.finishQuit();
  expect(calls.at(-1)).toBe("quit");
});

it("hands off one restart to the updater only after app cleanup completes", async () => {
  const { service, client, calls } = fixture();
  const cleanup = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  const shutdown = new QuitCoordinator(
    () => {
      service.stop();
      return cleanup.promise;
    },
    () => service.finishQuit(),
    (error) => done.reject(error),
  );
  client.quit = () => {
    calls.push("quit");
    shutdown.beforeQuit({ preventDefault() {} });
  };
  client.install = () => {
    calls.push("install");
    done.resolve();
  };
  await service.check();
  await service.apply("2.0.0");
  await service.apply("2.0.0");
  expect(calls).toEqual(["check", "download", "quit"]);
  cleanup.resolve();
  await done.promise;
  expect(calls).toEqual(["check", "download", "quit", "install"]);
});

it("keeps failures recoverable without exposing provider details or installing partial files", async () => {
  const { service, client, calls } = fixture();
  const check = client.check;
  const download = client.download;
  const fail = async () => {
    throw new Error("private response");
  };
  client.check = fail;
  await service.check();
  expect(service.snapshot).toEqual({ status: "failed", installed: "1.0.0" });
  client.check = check;
  client.download = fail;
  await service.check();
  expect(service.snapshot).toEqual({ status: "failed", installed: "1.0.0" });
  await service.apply("2.0.0");
  expect(calls).toEqual(["check"]);
  client.download = download;
  await service.check();
  expect(service.snapshot.status).toBe("ready");
});

it("ignores late checks and timer callbacks during shutdown", async () => {
  const { client, service, calls, start, states, tick } = fixture();
  const pending = Promise.withResolvers<string>();
  client.check = () => pending.promise;
  start();
  service.stop();
  pending.resolve("2.0.0");
  await pending.promise;
  tick();
  expect(calls).toEqual([]);
  expect(states.map((state) => state.status)).toEqual(["checking"]);
});

for (const format of ["portable", "deb"] as const) {
  it(`directs ${format} users to official downloads without running an installer`, async () => {
    const { service, calls } = fixture(format);
    await service.check();
    expect(service.snapshot).toEqual({
      status: "manual",
      installed: "1.0.0",
      version: "2.0.0",
      format,
    });
    await service.apply("2.0.0");
    expect(calls).toEqual(["check", "open"]);
  });
}
