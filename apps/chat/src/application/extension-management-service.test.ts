import type {
  ExtensionConfigStatus,
  OAuthState,
} from "@vokality/ragdoll-extensions";
import type { OperationResult } from "../../shared/operation";
import { describe, expect, it } from "bun:test";
import {
  ExtensionManagementService,
  type ExtensionManagementGateway,
} from "./extension-management-service";

describe("ExtensionManagementService", () => {
  it("derives built-in and configurable extension groups outside React", async () => {
    const service = new ExtensionManagementService(
      createGateway({
        getDiscoveredExtensions: async () => [
          {
            packageName: "@vokality/built-in",
            id: "built-in",
            name: "Built in",
            description: "Built in",
            canDisable: true,
            hasConfigSchema: true,
            hasOAuth: false,
          },
          {
            packageName: "@example/installed",
            id: "installed",
            name: "Installed",
            description: "Installed",
            canDisable: true,
            hasConfigSchema: false,
            hasOAuth: true,
          },
        ],
        getUserInstalledExtensions: async () => [
          {
            id: "installed",
            name: "Installed",
            version: "1.0.0",
            description: "Installed",
            path: "/extensions/installed",
            repoUrl: "https://github.com/example/installed",
            installedAt: "2026-07-19T00:00:00.000Z",
          },
        ],
      }),
    );

    const overview = await service.loadOverview();

    expect(overview.builtIn.map(({ id }) => id)).toEqual(["built-in"]);
    expect(overview.configurable.map(({ id }) => id)).toEqual([
      "built-in",
      "installed",
    ]);
  });

  it("reloads configuration and OAuth state after saving configuration", async () => {
    const calls: string[] = [];
    const configurationStatus: ExtensionConfigStatus = {
      isConfigured: true,
      missingFields: [],
      values: { clientId: "new-client-id" },
    };
    const oauthState: OAuthState = {
      status: "disconnected",
      isAuthenticated: false,
    };
    const service = new ExtensionManagementService(
      createGateway({
        setConfigValues: async () => {
          calls.push("save");
          return { success: true };
        },
        getConfigSchema: async () => ({
          clientId: {
            type: "string",
            label: "Client ID",
            required: true,
          },
        }),
        getConfigStatus: async () => {
          calls.push("configuration");
          return configurationStatus;
        },
        getOAuthState: async () => {
          calls.push("oauth");
          return oauthState;
        },
      }),
    );

    const result = await service.saveConfiguration("example", {
      clientId: "new-client-id",
    });

    expect(calls[0]).toBe("save");
    expect(new Set(calls.slice(1))).toEqual(
      new Set(["configuration", "oauth"]),
    );
    expect(result).toEqual({
      configuration: {
        schema: {
          clientId: {
            type: "string",
            label: "Client ID",
            required: true,
          },
        },
        status: configurationStatus,
        values: { clientId: "new-client-id" },
      },
      oauth: oauthState,
    });
  });
});

function createGateway(
  overrides: Partial<ExtensionManagementGateway>,
): ExtensionManagementGateway {
  const success = async (): Promise<OperationResult> => ({ success: true });

  return {
    checkExtensionUpdates: async () => [],
    disconnectOAuth: success,
    getConfigSchema: async () => null,
    getConfigStatus: async () => null,
    getDisabledExtensions: async () => [],
    retryExtension: async () => ({ success: true }),
    getDiscoveredExtensions: async () => [],
    getOAuthState: async () => null,
    getUserInstalledExtensions: async () => [],
    openExternal: async () => ({ success: true }),
    getExtensionMarketplace: async () => [],
    installMarketplaceExtension: async () => ({
      success: false,
      error: "unused",
    }),
    installExtensionFromGitHub: async () => ({
      success: false,
      error: "not implemented",
    }),
    onOAuthConnected: () => () => undefined,
    onOAuthFailed: () => () => undefined,
    setConfigValues: success,
    setDisabledExtensions: success,
    startOAuthFlow: success,
    uninstallExtension: success,
    updateExtension: async () => ({
      success: false,
      error: "not implemented",
    }),
    ...overrides,
  };
}

it("serializes toggles against persisted state so different extensions do not overwrite each other", async () => {
  let disabled: string[] = [];
  const writes: string[][] = [];
  const service = new ExtensionManagementService(
    createGateway({
      getDisabledExtensions: async () => [...disabled],
      setDisabledExtensions: async (ids) => {
        writes.push([...ids]);
        disabled = [...ids];
        return { success: true };
      },
    }),
  );
  await Promise.all([service.toggle("example"), service.toggle("tasks")]);
  expect(writes).toEqual([["example"], ["example", "tasks"]]);
  await Promise.all([service.toggle("example"), service.toggle("example")]);
  expect(disabled).toEqual(["tasks", "example"]);
});

it("a failed toggle does not poison later operations or overview loading", async () => {
  let attempts = 0;
  let disabled: string[] = [];
  const service = new ExtensionManagementService(
    createGateway({
      getDisabledExtensions: async () => disabled,
      setDisabledExtensions: async (ids) => {
        if (++attempts === 1) return { success: false, error: "failed" };
        disabled = ids;
        return { success: true };
      },
    }),
  );
  const failed = service.toggle("example");
  const successful = service.toggle("tasks");
  const overview = service.loadOverview();
  await expect(failed).rejects.toThrow("failed");
  expect(await successful).toEqual(["tasks"]);
  expect((await overview).disabled).toEqual(["tasks"]);
});

it("sends a field the user emptied as cleared but leaves untouched empty fields alone", async () => {
  const sent: Record<string, unknown>[] = [];
  const service = new ExtensionManagementService(
    createGateway({
      setConfigValues: async (_extensionId, values) => {
        sent.push(values);
        return { success: true };
      },
      getConfigSchema: async () => ({
        clientId: { type: "string", label: "Client ID", required: true },
        clientSecret: { type: "string", label: "Secret", secret: true },
      }),
      getConfigStatus: async () => ({
        isConfigured: false,
        missingFields: ["clientId"],
        values: {},
      }),
    }),
  );

  // clientSecret is empty because saved secrets load redacted, not because
  // the user cleared it.
  await service.saveConfiguration(
    "example",
    { clientId: "", clientSecret: "" },
    new Set(["clientId"]),
  );

  expect(sent).toEqual([{ clientId: "" }]);
});
