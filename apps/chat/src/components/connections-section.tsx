import type { ConnectionListing } from "../../shared/connection-catalog";
import { ConnectionMarketplace } from "./connection-marketplace";
import { ConnectionLogo } from "./connection-logo";
import {
  connectionSaveSchema,
  type ConnectionInfo,
  type ConnectionConfig,
} from "../../shared/connections";
import { Disclosure } from "./ui/disclosure";
import { Field } from "./ui/field";
import { Switch } from "./ui/switch";
import { Button } from "./ui/button";
import { TextInput } from "./ui/input";
import { Select } from "./ui/select";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import type { ConnectionManagementService } from "../application/connection-management-service";
import { useTimedConfirm } from "../hooks/use-timed-confirm";
import "./connections-section.css";

type EditorTarget =
  | { kind: "custom" }
  | { kind: "marketplace"; listing: ConnectionListing }
  | { kind: "edit"; connection: ConnectionInfo };

export interface ConnectionsNavigation {
  /** Closes the open form or marketplace. Returns false at the first view. */
  back: () => boolean;
}

export function ConnectionsSection({
  service,
  ref,
}: {
  service: ConnectionManagementService;
  ref?: Ref<ConnectionsNavigation>;
}) {
  const [connections, setConnections] = useState<ConnectionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const section = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [savedId, setSavedId] = useState<string>();
  const showMarket = browsing || (!loading && !error && !connections.length);
  const hasSavedRow = connections.some(
    (connection) => connection.id === savedId,
  );
  useImperativeHandle(
    ref,
    () => ({
      back: () => {
        if (editor) setEditor(null);
        else if (browsing) setBrowsing(false);
        else return false;
        return true;
      },
    }),
    [editor, browsing],
  );
  const browseButton = useRef<HTMLButtonElement>(null);
  const wasBrowsing = useRef(false);
  useLayoutEffect(() => {
    if (browsing)
      section.current
        ?.querySelector<HTMLInputElement>('input[type="search"]')
        ?.focus();
    else if (wasBrowsing.current && !savedId) browseButton.current?.focus();
    wasBrowsing.current = browsing;
  }, [browsing, savedId]);
  const openEditor = (target: EditorTarget) => {
    previousFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setEditor(target);
  };
  useLayoutEffect(() => {
    if (editor) {
      const heading = section.current?.querySelector<HTMLElement>(
        ".connection-editor h4",
      );
      heading?.focus();
      heading?.scrollIntoView({ block: "nearest" });
    } else if (savedId && hasSavedRow) {
      const row = section.current?.querySelector<HTMLElement>(
        `[data-connection-id="${savedId}"]`,
      );
      if (row) {
        row.focus();
        row.scrollIntoView({ block: "nearest" });
        setSavedId(undefined);
      }
    } else {
      previousFocus.current?.focus();
      previousFocus.current = null;
    }
  }, [editor, savedId, hasSavedRow]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        const result = await service.list();
        if (active && request === generation) {
          setConnections(result);
          setError(null);
          setLoading(false);
        }
      } catch {
        if (active && request === generation) {
          setError("Could not load connections");
          setLoading(false);
        }
      }
    };
    const unsubscribe = service.subscribe(() => {
      void refresh();
    });
    void refresh();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [service, attempt]);
  return (
    <section
      ref={section}
      className="connections-section"
      data-density="compact"
      aria-label="Manage connections"
    >
      <div hidden={editor !== null}>
        {loading && <p role="status">Loading connections…</p>}
        {error && (
          <p role="alert" className="connections-error">
            {error}{" "}
            <Button
              onClick={() => {
                setError(null);
                setLoading(true);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
          </p>
        )}
        {showMarket ? (
          <ConnectionMarketplace
            service={service}
            connections={connections}
            onSelect={(listing) => openEditor({ kind: "marketplace", listing })}
            onCustom={() => openEditor({ kind: "custom" })}
            onDone={() => setBrowsing(false)}
          />
        ) : (
          !loading &&
          !error && (
            <>
              <div className="connections-heading">
                <h3>My connections</h3>
                <Button
                  ref={browseButton}
                  variant="primary"
                  onClick={() => setBrowsing(true)}
                >
                  Add connection
                </Button>
              </div>
              <p className="connections-hint">
                Connect a service, then use its switch to let Lumen use its
                tools.
              </p>
              <div className="connections-list">
                {connections.map((connection) => (
                  <ConnectionRow
                    key={connection.id}
                    connection={connection}
                    service={service}
                    onEdit={() => openEditor({ kind: "edit", connection })}
                  />
                ))}
              </div>
            </>
          )
        )}
      </div>
      {editor && (
        <ConnectionEditor
          target={editor}
          service={service}
          onClose={() => setEditor(null)}
          onSaved={(saved) => {
            previousFocus.current = null;
            setSavedId(saved.id);
            setBrowsing(false);
            setEditor(null);
          }}
        />
      )}
    </section>
  );
}

const statusLabels: Record<ConnectionInfo["status"], string> = {
  disconnected: "Disconnected",
  connecting: "Connecting…",
  connected: "Connected",
  needs_auth: "Sign-in needed",
  error: "Connection failed",
};
function ConnectionRow({
  connection,
  service,
  onEdit,
}: {
  connection: ConnectionInfo;
  service: ConnectionManagementService;
  onEdit: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (operation: () => Promise<void>) => {
    setPending(true);
    setError(null);
    try {
      await operation();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Connection action failed",
      );
    } finally {
      setPending(false);
    }
  };
  const connecting = connection.status === "connecting";
  const row = useRef<HTMLElement>(null);
  return (
    <article
      ref={row}
      tabIndex={-1}
      data-connection-id={connection.id}
      className="connection-row"
      aria-label={connection.name}
    >
      <div className="connection-summary">
        <ConnectionLogo
          serverUrl={connection.serverUrl}
          githubAvatarId={connection.origin?.avatarId}
        />
        <div className="connection-identity">
          <strong>{connection.name}</strong>
          <span title={connection.serverUrl}>{connection.serverUrl}</span>
        </div>
        <Switch
          checked={connection.enabled}
          aria-label={`Allow ${connection.name} for agent`}
          title="Allow agent to use this connection"
          disabled={pending || connecting}
          onCheckedChange={(checked) =>
            void run(() => service.enable(connection.id, checked))
          }
        />
      </div>
      <div className="connection-status" role="status">
        <span className={`connection-dot ${connection.status}`} />
        {statusLabels[connection.status]}
        {connection.status === "connected" && (
          <span>
            · {connection.toolCount} tools ·{" "}
            {connection.enabled ? "Agent access on" : "Agent access off"}
          </span>
        )}
      </div>
      {(error || connection.error) && (
        <p role="alert" className="connections-error">
          {error || connection.error}
        </p>
      )}
      {connection.allowedToolTitles.length > 0 && (
        <div className="connection-approvals">
          <p>
            Runs without asking you:{" "}
            <strong>{connection.allowedToolTitles.join(", ")}</strong>
          </p>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await service.resetApprovals(connection.id);
                row.current?.focus();
              })
            }
          >
            Ask every time
          </Button>
        </div>
      )}
      <ConnectionActions
        connection={connection}
        pending={pending}
        onEdit={onEdit}
        service={service}
        run={run}
      />
    </article>
  );
}

function ConnectionActions({
  connection,
  pending,
  onEdit,
  service,
  run,
}: {
  connection: ConnectionInfo;
  pending: boolean;
  onEdit: () => void;
  service: ConnectionManagementService;
  run: (operation: () => Promise<void>) => Promise<void>;
}) {
  const confirm = useTimedConfirm();
  const connecting = connection.status === "connecting";
  return (
    <div className="connection-actions">
      {connection.status !== "connected" && !connecting && (
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => void run(() => service.connect(connection.id))}
        >
          {connection.authentication.type === "oauth"
            ? "Sign in / connect"
            : "Connect"}
        </Button>
      )}
      {(connection.status === "connected" || connecting) && (
        <Button
          variant="secondary"
          onClick={() => void run(() => service.disconnect(connection.id))}
        >
          {connecting ? "Cancel" : "Disconnect"}
        </Button>
      )}
      <Button
        variant="secondary"
        disabled={pending || connecting}
        onClick={onEdit}
      >
        Edit
      </Button>
      <Button
        variant={confirm.isArmed ? "danger" : "plain"}
        className={confirm.isArmed ? undefined : "connection-remove"}
        disabled={pending || connecting}
        onClick={(event) => {
          if (confirm.press(event))
            void run(() => service.remove(connection.id));
        }}
      >
        {confirm.isArmed ? "Confirm remove" : "Remove"}
      </Button>
    </div>
  );
}

interface ConnectionDraft {
  name: string;
  url: string;
  auth: ConnectionConfig["authentication"]["type"];
  clientId: string;
  metadataUrl: string;
  port: string;
  token: string;
}

function createConnectionDraft(connection?: ConnectionConfig): ConnectionDraft {
  const oauth =
    connection?.authentication.type === "oauth"
      ? connection.authentication
      : undefined;
  return {
    name: connection?.name ?? "",
    url: connection?.serverUrl ?? "",
    auth: connection?.authentication.type ?? "oauth",
    clientId: oauth?.clientId ?? "",
    metadataUrl: oauth?.clientMetadataUrl ?? "",
    port: oauth?.callbackPort?.toString() ?? "",
    token: "",
  };
}

function parseConnectionDraft(
  draft: ConnectionDraft,
  connection?: ConnectionInfo,
  origin?: ConnectionConfig["origin"],
) {
  const { name, url, auth, clientId, metadataUrl, port, token } = draft;
  if (
    auth === "bearer" &&
    !token.trim() &&
    (connection?.authentication.type !== "bearer" ||
      connection.serverUrl !== url)
  ) {
    return {
      success: false,
      error: "Enter the access token for this server",
    } as const;
  }
  const parsed = connectionSaveSchema.safeParse({
    id: connection?.id,
    origin,
    name,
    serverUrl: url,
    authentication:
      auth === "oauth"
        ? {
            type: auth,
            clientId: clientId.trim() || undefined,
            clientMetadataUrl: metadataUrl.trim() || undefined,
            callbackPort: port ? Number(port) : undefined,
          }
        : { type: auth },
    bearerToken: auth === "bearer" ? token.trim() || undefined : undefined,
  });
  if (!parsed.success)
    return {
      success: false,
      error: parsed.error.issues.map((issue) => issue.message).join(". "),
    } as const;
  return parsed;
}

function ConnectionEditor({
  target,
  service,
  onClose,
  onSaved,
}: {
  target: EditorTarget;
  service: ConnectionManagementService;
  onClose: () => void;
  onSaved: (saved: ConnectionInfo) => void;
}) {
  const connection = target.kind === "edit" ? target.connection : undefined;
  const listing = target.kind === "marketplace" ? target.listing : undefined;
  const [draft, setDraft] = useState(() =>
    createConnectionDraft(connection ?? listing),
  );
  const { name, url, auth, clientId, metadataUrl, port, token } = draft;
  const changeDraft = <K extends keyof ConnectionDraft>(
    key: K,
    value: ConnectionDraft[K],
  ) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="connection-editor"
      aria-label={connection ? "Edit connection" : "Add connection"}
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = parseConnectionDraft(draft, connection, listing?.origin);
        if (!parsed.success) {
          setError(parsed.error);
          return;
        }
        setSaving(true);
        setError(null);
        void service
          .save(parsed.data)
          .then(onSaved)
          .catch(() => {
            setError(
              "Could not save the connection. Check secure credential storage and try again.",
            );
          })
          .finally(() => setSaving(false));
      }}
    >
      <h4 tabIndex={-1}>
        {connection
          ? "Edit connection"
          : listing
            ? `Add ${listing.name}`
            : "Custom connection"}
      </h4>
      {listing && (
        <div className="connection-review">
          <div className="connection-summary">
            <ConnectionLogo
              serverUrl={listing.serverUrl}
              githubAvatarId={listing.origin?.avatarId}
            />
            <strong>
              {listing.origin ? "GitHub MCP Registry" : "Featured service"}
            </strong>
          </div>
          {listing.origin && <bdi>{listing.origin.serverName}</bdi>}
          <bdi>{listing.serverUrl}</bdi>
          <p>
            Check the server address and sign-in method before sharing
            credentials. Only connect services you trust.
          </p>
        </div>
      )}
      <Field label="Name">
        {(control) => (
          <TextInput
            {...control}
            required
            maxLength={80}
            value={name}
            onChange={(event) => changeDraft("name", event.target.value)}
            placeholder="Connection name"
            disabled={saving}
          />
        )}
      </Field>
      {!listing && (
        <>
          <Field label="Server URL">
            {(control) => (
              <TextInput
                {...control}
                type="url"
                required
                value={url}
                onChange={(event) => changeDraft("url", event.target.value)}
                placeholder="https://service.example/mcp"
                spellCheck={false}
                disabled={saving}
              />
            )}
          </Field>
          <p className="connections-hint">
            Streamable HTTP MCP endpoint. Local HTTP servers are supported.
          </p>
        </>
      )}
      <Field label="Authentication">
        {(control) => (
          <Select<typeof auth>
            {...control}
            value={auth}
            disabled={saving}
            onValueChange={(auth) =>
              setDraft((current) => ({ ...current, auth, token: "" }))
            }
            options={[
              { value: "oauth", label: "OAuth — sign in with provider" },
              { value: "bearer", label: "Access token" },
              { value: "none", label: "No authentication" },
            ]}
          />
        )}
      </Field>
      {auth === "bearer" && (
        <Field label="Access token">
          {(control) => (
            <TextInput
              {...control}
              type="password"
              autoComplete="new-password"
              value={token}
              onChange={(event) => changeDraft("token", event.target.value)}
              placeholder={
                connection?.authentication.type === "bearer"
                  ? "Leave blank to keep saved token"
                  : "Provider access token"
              }
              disabled={saving}
            />
          )}
        </Field>
      )}
      {auth === "oauth" && (
        <Disclosure summary="Provider client settings (optional)">
          <p className="connections-hint">
            Most providers discover login automatically. Supply client details
            only when your provider requires them.
          </p>
          <Field label="Public client ID">
            {(control) => (
              <TextInput
                {...control}
                value={clientId}
                onChange={(event) =>
                  changeDraft("clientId", event.target.value)
                }
                disabled={saving}
              />
            )}
          </Field>
          <Field label="Client metadata document URL">
            {(control) => (
              <TextInput
                {...control}
                type="url"
                value={metadataUrl}
                onChange={(event) =>
                  changeDraft("metadataUrl", event.target.value)
                }
                disabled={saving}
              />
            )}
          </Field>
          <Field label="Callback port">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                min={1024}
                max={65535}
                value={port}
                placeholder="Automatic"
                onChange={(event) => changeDraft("port", event.target.value)}
                disabled={saving}
              />
            )}
          </Field>
          {connection && port && (
            <p className="connections-hint">
              Redirect URI: http://127.0.0.1:{port}/oauth/callback/
              {connection.id}
            </p>
          )}
        </Disclosure>
      )}
      <p className="connections-hint">
        {connection
          ? "Credentials stay in Lumen’s encrypted storage."
          : "Save first, then connect. Agent access stays off until you turn it on."}
      </p>
      {connection && (
        <p className="connections-hint">
          Changing the server or authentication clears its saved credentials.
        </p>
      )}
      {error && (
        <p className="connections-error" role="alert">
          {error}
        </p>
      )}
      <div className="connection-actions">
        <Button
          variant="primary"
          type="submit"
          loading={saving}
          loadingLabel="Saving…"
        >
          Save connection
        </Button>
        <Button variant="secondary" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
