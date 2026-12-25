import { createFakeElectronAPI, mustElement } from "./fixture-fakes.ts";
import React, { act, StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import type { InstallResult } from "../shared/extensions.ts";
import type { OperationResult } from "../shared/operation.ts";
import { ExtensionManagementService } from "../src/application/extension-management-service.ts";
import { useExtensionSettings } from "../src/hooks/use-extension-settings.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Deferred<T> = ReturnType<typeof Promise.withResolvers<T>>;

let api: ReturnType<typeof useExtensionSettings> | undefined;
let request: Deferred<InstallResult> | undefined;
const calls: string[] = [];
const operationCalls: string[] = [];
const updateRequests = new Map<string, Deferred<InstallResult>>();
const uninstallRequests = new Map<string, Deferred<OperationResult>>();

function check(value: unknown, message: string): void {
  if (!value) throw new Error(message);
}

const service = new ExtensionManagementService(
  createFakeElectronAPI({
    installExtensionFromGitHub: (url) => {
      calls.push(url);
      if (!request) throw new Error("Missing install request");
      return request.promise;
    },
    updateExtension: (id) => {
      operationCalls.push(`update:${id}`);
      const pending = updateRequests.get(id);
      if (!pending) throw new Error(`Missing update request for ${id}`);
      return pending.promise;
    },
    uninstallExtension: (id) => {
      operationCalls.push(`uninstall:${id}`);
      const pending = uninstallRequests.get(id);
      if (!pending) throw new Error(`Missing uninstall request for ${id}`);
      return pending.promise;
    },
  }),
);

function Sample() {
  const state = useExtensionSettings(service, true);
  useLayoutEffect(() => {
    api = state;
  });
  return null;
}

const resultElement = mustElement("result");
const root = createRoot(mustElement("root"));

const getApi = (): ReturnType<typeof useExtensionSettings> => {
  if (!api) throw new Error("Extension settings hook did not mount");
  return api;
};

try {
  await act(async () =>
    root.render(
      React.createElement(StrictMode, null, React.createElement(Sample)),
    ),
  );
  await act(async () =>
    getApi().setInstallUrl("https://github.com/example/first"),
  );
  request = Promise.withResolvers<InstallResult>();
  let pending: Promise<string | undefined> | undefined;
  await act(async () => {
    pending = getApi().install();
    void getApi().install();
  });
  check(calls.length === 1, "Duplicate install reached the service");
  await act(async () =>
    getApi().setInstallUrl("https://github.com/example/second"),
  );
  await act(async () => {
    request?.resolve({
      success: true,
      extensionId: "first",
      name: "First",
      version: "1.0.0",
    });
    await pending;
  });
  check(
    getApi().installUrl === "https://github.com/example/second",
    "Install erased a newer URL",
  );
  check(!getApi().isInstalling, "Install remained busy");
  request = Promise.withResolvers<InstallResult>();
  await act(async () => {
    pending = getApi().install();
  });
  await act(async () => {
    request?.resolve({ success: false, error: "Install failed" });
    await pending;
  });
  check(
    getApi().installUrl.endsWith("/second"),
    "Failure erased the retry URL",
  );
  check(
    getApi().notice?.text === "Install failed",
    "Failure was not displayed",
  );
  request = Promise.withResolvers<InstallResult>();
  await act(async () => {
    pending = getApi().install();
  });
  await act(async () => {
    request?.resolve({
      success: true,
      extensionId: "second",
      name: "Second",
      version: "1.0.0",
    });
    await pending;
  });
  check(
    calls.length === 3 && getApi().installUrl === "",
    "Retry did not clear the submitted URL",
  );
  const firstUpdate = Promise.withResolvers<InstallResult>();
  const secondUninstall = Promise.withResolvers<OperationResult>();
  updateRequests.set("first", firstUpdate);
  uninstallRequests.set("second", secondUninstall);
  let first: Promise<void> | undefined;
  let second: Promise<void> | undefined;
  await act(async () => {
    first = getApi().update("first");
    second = getApi().uninstall("second");
    void getApi().update("first");
    void getApi().uninstall("first");
    void getApi().update("second");
  });
  check(
    operationCalls.join(",") === "update:first,uninstall:second",
    "Conflicting operation reached service",
  );
  check(
    getApi().pendingOperations.get("first") === "update" &&
      getApi().pendingOperations.get("second") === "uninstall",
    "Concurrent rows lost pending state",
  );
  await act(async () => {
    firstUpdate.resolve({
      success: true,
      extensionId: "first",
      name: "First",
      version: "1.0.1",
    });
    await first;
  });
  check(
    !getApi().pendingOperations.has("first") &&
      getApi().pendingOperations.has("second"),
    "Completing one row cleared another row",
  );
  await act(async () => {
    secondUninstall.reject(new Error("Uninstall failed"));
    await second;
  });
  check(
    getApi().pendingOperations.size === 0 &&
      getApi().notice?.text === "Uninstall failed",
    "Failure did not release its row",
  );
  const retryUninstall = Promise.withResolvers<OperationResult>();
  uninstallRequests.set("second", retryUninstall);
  await act(async () => {
    second = getApi().uninstall("second");
  });
  await act(async () => {
    retryUninstall.resolve({ success: true });
    await second;
  });
  check(
    operationCalls.length === 3 && getApi().pendingOperations.size === 0,
    "Row could not retry after failure",
  );
  await act(async () => root.unmount());
  resultElement.textContent =
    "PASS: install draft preservation, duplicate prevention, concurrent rows, conflicting actions, failure, and retry";
} catch (error) {
  resultElement.textContent = `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
