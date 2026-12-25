import { createFakeElectronAPI, mustElement } from "./fixture-fakes.ts";
import React, { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import type { ConfigSchema, OAuthState } from "@vokality/ragdoll-extensions";
import type { OAuthConnectedEvent } from "../shared/extensions.ts";
import { ExtensionManagementService } from "../src/application/extension-management-service.ts";
import { ExtensionConfigModal } from "../src/components/extension-config-modal.tsx";
import { useExtensionConfiguration } from "../src/hooks/use-extension-configuration.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Deferred<T> = ReturnType<typeof Promise.withResolvers<T>>;

const schema: ConfigSchema = { name: { type: "string", label: "Name" } };
const storedNames = new Map<string, string>();
let saveRequest: Deferred<string> | undefined;
let api: ReturnType<typeof useExtensionConfiguration> | undefined;
let saveCalls = 0;
let connected: ((event: OAuthConnectedEvent) => void) | undefined;
let oauthError: Error | null = null;

const service = new ExtensionManagementService(
  createFakeElectronAPI({
    getConfigSchema: async () => schema,
    getConfigStatus: async (id) => ({
      isConfigured: true,
      missingFields: [],
      values: { name: storedNames.get(id) ?? id },
    }),
    getOAuthState: async () => {
      if (oauthError) throw oauthError;
      return null;
    },
    setConfigValues: async (id) => {
      saveCalls++;
      if (!saveRequest) throw new Error("Missing save request");
      const persistedName = await saveRequest.promise;
      storedNames.set(id, persistedName);
      return { success: true };
    },
    onOAuthConnected: (callback) => {
      connected = callback;
      return () => {};
    },
  }),
);

function Sample({ id }: { id: string }) {
  const state = useExtensionConfiguration(service, {
    extensionId: id,
    hasConfig: true,
    hasOAuth: true,
    isOpen: true,
  });
  useLayoutEffect(() => {
    api = state;
  });
  return null;
}

const resultElement = mustElement("result");
const root = createRoot(mustElement("root"));
const render = (id: string) =>
  act(async () => root.render(React.createElement(Sample, { id })));

function check(value: unknown, message: string): void {
  if (!value) throw new Error(message);
}

const getApi = (): ReturnType<typeof useExtensionConfiguration> => {
  if (!api) throw new Error("Configuration hook did not mount");
  return api;
};

try {
  await render("first");
  await act(async () => getApi().changeValue("name", "submitted"));
  saveRequest = Promise.withResolvers<string>();
  let pending: Promise<void> | undefined;
  await act(async () => {
    pending = getApi().save();
    void getApi().save();
  });
  check(saveCalls === 1, "Duplicate save was sent");
  await act(async () => getApi().changeValue("name", "newer edit"));
  await act(async () => {
    saveRequest?.resolve("submitted");
    await pending;
  });
  check(getApi().values.name === "newer edit", "Save erased newer edit");
  saveRequest = Promise.withResolvers<string>();
  await act(async () => {
    pending = getApi().save();
  });
  await render("second");
  await act(async () => {
    saveRequest?.resolve("old response");
    await pending;
  });
  check(
    getApi().values.name === "second",
    "Old save changed another extension",
  );
  check(!getApi().saving, "Saving indicator was left active");
  oauthError = new Error("OAuth refresh failed");
  await act(async () => {
    if (!connected) throw new Error("Missing OAuth connected callback");
    connected({ extensionId: "second" });
  });
  check(
    getApi().error === "OAuth refresh failed",
    "OAuth refresh failure escaped the hook",
  );

  // Closing the browser tab leaves the sign-in waiting. It can be cancelled.
  let oauth: OAuthState = { status: "disconnected", isAuthenticated: false };
  let cancelled = 0;
  await act(async () =>
    root.render(
      React.createElement(ExtensionConfigModal, {
        isOpen: true,
        onClose: () => {},
        extensionId: "music",
        extensionName: "Music",
        hasConfig: false,
        hasOAuth: true,
        service: new ExtensionManagementService(
          createFakeElectronAPI({
            getOAuthState: async () => oauth,
            startOAuthFlow: async () => {
              oauth = { status: "connecting", isAuthenticated: false };
              return { success: true };
            },
            disconnectOAuth: async () => {
              cancelled++;
              oauth = { status: "disconnected", isAuthenticated: false };
              return { success: true };
            },
          }),
        ),
      }),
    ),
  );
  const button = (label: string): HTMLButtonElement | undefined =>
    [...document.querySelectorAll("button")].find(
      (element) => element.textContent.trim() === label,
    );
  const connectButton = button("Connect account");
  if (!connectButton) throw new Error("Missing Connect account button");
  await act(async () => connectButton.click());
  const cancelButton = button("Cancel");
  if (!cancelButton)
    throw new Error("A waiting sign-in could not be cancelled");
  await act(async () => cancelButton.click());
  const connectAfterCancel = button("Connect account");
  check(
    cancelled === 1 &&
      connectAfterCancel &&
      !connectAfterCancel.disabled &&
      !button("Cancel"),
    "Cancelling did not make it possible to sign in again",
  );
  resultElement.textContent =
    "PASS: duplicate save, edits during save, extension switch, OAuth failure and cancelled sign-in";
} catch (error) {
  resultElement.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  throw error;
} finally {
  await act(async () => root.unmount());
}
