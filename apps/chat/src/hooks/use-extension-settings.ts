import type {
  ExtensionInfo,
  InstalledExtension,
  MarketplaceSelection,
  UpdateCheckResult,
} from "../../shared/extensions";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ExtensionManagementService } from "../application/extension-management-service";

export interface SettingsNotice {
  tone: "info" | "error";
  text: string;
}

type ExtensionOperation = "retry" | "toggle" | "update" | "uninstall";

type OverviewLoad =
  { status: "loading" | "ready" } | { status: "error"; message: string };

export function useExtensionSettings(
  service: ExtensionManagementService,
  isOpen: boolean,
) {
  const [overviewLoad, setOverviewLoad] = useState<OverviewLoad>({
    status: "loading",
  });
  const [available, setAvailable] = useState<ExtensionInfo[]>([]);
  const [builtIn, setBuiltIn] = useState<ExtensionInfo[]>([]);
  const [configurable, setConfigurable] = useState<ExtensionInfo[]>([]);
  const [disabled, setDisabled] = useState<string[]>([]);
  const [installed, setInstalled] = useState<InstalledExtension[]>([]);
  const [updates, setUpdates] = useState<UpdateCheckResult[]>([]);
  const [installUrl, setInstallUrl] = useState("");
  const [notice, setNotice] = useState<SettingsNotice | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const installPending = useRef(false);
  const installUrlVersion = useRef(0);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const operations = useRef(new Map<string, ExtensionOperation>());
  const [pendingOperations, setPendingOperations] = useState<
    ReadonlyMap<string, ExtensionOperation>
  >(() => new Map());
  const refreshGeneration = useRef(0);

  const beginOperation = useCallback(
    (id: string, operation: ExtensionOperation) => {
      if (operations.current.has(id)) return false;
      operations.current.set(id, operation);
      setPendingOperations(new Map(operations.current));
      return true;
    },
    [],
  );

  const finishOperation = useCallback((id: string) => {
    operations.current.delete(id);
    setPendingOperations(new Map(operations.current));
  }, []);

  const applyOverview = useCallback(
    (
      generation: number,
      overview: Awaited<ReturnType<ExtensionManagementService["loadOverview"]>>,
    ) => {
      if (generation !== refreshGeneration.current) return;
      setOverviewLoad({ status: "ready" });
      setAvailable(overview.available);
      setBuiltIn(overview.builtIn);
      setConfigurable(overview.configurable);
      setDisabled(overview.disabled);
      setInstalled(overview.installed);
    },
    [],
  );

  const loadOverview = useCallback(async () => {
    const generation = ++refreshGeneration.current;
    try {
      const overview = await service.loadOverview();
      applyOverview(generation, overview);
    } catch (error) {
      if (generation !== refreshGeneration.current) return;
      setOverviewLoad({ status: "error", message: getErrorMessage(error) });
    }
  }, [applyOverview, service]);

  const refresh = useCallback(() => {
    setOverviewLoad({ status: "loading" });
    return loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!isOpen) return;
    void loadOverview();
    return () => {
      refreshGeneration.current += 1;
    };
  }, [isOpen, loadOverview]);

  const install = useCallback(
    async (selection?: MarketplaceSelection) => {
      const url = installUrl.trim();
      if ((!url && !selection) || installPending.current) return;
      installPending.current = true;
      const submittedVersion = installUrlVersion.current;
      setIsInstalling(true);
      setNotice(null);
      try {
        const result = selection
          ? await service.installMarketplace(selection)
          : await service.install(url);
        if (!result.success) {
          setNotice({ tone: "error", text: result.error });
          return;
        }
        if (!selection && installUrlVersion.current === submittedVersion)
          setInstallUrl("");
        setNotice({
          tone: "info",
          text: result.message ?? result.name + " installed.",
        });
        await refresh();
        return result.extensionId;
      } catch (error) {
        setNotice({ tone: "error", text: getErrorMessage(error) });
      } finally {
        installPending.current = false;
        setIsInstalling(false);
      }
    },
    [installUrl, refresh, service],
  );

  const uninstall = useCallback(
    async (extensionId: string) => {
      if (!beginOperation(extensionId, "uninstall")) return;
      setNotice(null);
      try {
        const result = await service.uninstall(extensionId);
        if (!result.success) {
          setNotice({ tone: "error", text: result.error });
          return;
        }
        setUpdates((current) =>
          current.filter((item) => item.extensionId !== extensionId),
        );
        setNotice({ tone: "info", text: "Extension removed." });
        await refresh();
      } catch (error) {
        setNotice({ tone: "error", text: getErrorMessage(error) });
      } finally {
        finishOperation(extensionId);
      }
    },
    [beginOperation, finishOperation, refresh, service],
  );

  const checkUpdates = useCallback(async () => {
    setIsCheckingUpdates(true);
    setUpdates([]);
    setNotice(null);
    try {
      const results = await service.checkUpdates();
      setUpdates(results);
      if (
        results.length &&
        results.every((item) => !("error" in item) && !item.hasUpdate)
      )
        setNotice({
          tone: "info",
          text: "All installed extensions are up to date.",
        });
    } catch (error) {
      setNotice({ tone: "error", text: getErrorMessage(error) });
    } finally {
      setIsCheckingUpdates(false);
    }
  }, [service]);

  const update = useCallback(
    async (extensionId: string, digest?: string) => {
      if (!beginOperation(extensionId, "update")) return;
      setNotice(null);
      try {
        const result = await service.update(extensionId, digest);
        if (!result.success) {
          setNotice({ tone: "error", text: result.error });
          return;
        }
        setUpdates((current) =>
          current.filter((entry) => entry.extensionId !== extensionId),
        );
        setNotice({
          tone: "info",
          text:
            result.message ??
            result.name + " updated to " + result.version + ".",
        });
        await refresh();
      } catch (error) {
        setNotice({ tone: "error", text: getErrorMessage(error) });
      } finally {
        finishOperation(extensionId);
      }
    },
    [beginOperation, finishOperation, refresh, service],
  );

  const toggle = useCallback(
    async (extensionId: string) => {
      if (!beginOperation(extensionId, "toggle")) return;
      const generation = ++refreshGeneration.current;
      try {
        const next = await service.toggle(extensionId);
        if (generation === refreshGeneration.current) {
          setDisabled(next);
          setOverviewLoad({ status: "ready" });
          // Claiming the generation discarded any overview load in flight, and
          // the toggle itself changed what is loaded. Resync quietly.
          await loadOverview();
        }
      } catch (error) {
        setNotice({ tone: "error", text: getErrorMessage(error) });
        if (generation === refreshGeneration.current) await refresh();
        else await loadOverview();
      } finally {
        finishOperation(extensionId);
      }
    },
    [beginOperation, finishOperation, loadOverview, refresh, service],
  );

  return {
    overviewLoad,
    available,
    builtIn,
    configurable,
    disabled,
    installed,
    updates,
    installUrl,
    notice,
    isInstalling,
    isCheckingUpdates,
    pendingOperations,
    setInstallUrl: (value: string) => {
      installUrlVersion.current += 1;
      setInstallUrl(value);
      setNotice(null);
    },
    clearNotice: () => setNotice(null),
    refresh,
    install,
    uninstall,
    checkUpdates,
    update,
    async retry(id: string) {
      if (!beginOperation(id, "retry")) return;
      setNotice(null);
      try {
        const result = await service.retryExtension(id);
        if (!result.success) setNotice({ tone: "error", text: result.error });
        else await loadOverview();
      } catch (error) {
        setNotice({ tone: "error", text: getErrorMessage(error) });
      } finally {
        finishOperation(id);
      }
    },
    toggle,
  };
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
