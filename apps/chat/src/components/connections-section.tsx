import type { ConnectionListing } from "../../shared/connection-catalog";
import { ConnectionMarketplace } from "./connection-marketplace";
import { ConnectionLogo } from "./connection-logo";
import type { ConnectionInfo } from "../../shared/connections";
import {
  createConnectionDraft,
  parseConnectionDraft,
  type StdioDraft,
  type RemoteDraft,
} from "./connection-draft";
import { Icon } from "./ui/icons";
import { Disclosure } from "./ui/disclosure";
import { Field } from "./ui/field";
import { Notice } from "./ui/notice";
import { Switch } from "./ui/switch";
import { Button } from "./ui/button";
import { Textarea, TextInput } from "./ui/input";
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
                  variant="secondary"
                  onClick={() => setBrowsing(true)}
                >
                  Add connection
                </Button>
              </div>
              <p className="connections-hint">
                Lumen can only use the services you turn on.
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
  disconnected: "Not connected",
  connecting: "Connecting…",
  connected: "Connected",
  needs_auth: "Sign-in needed",
  error: "Couldn’t connect",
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
        failure instanceof Error
          ? failure.message
          : "That didn’t work. Try again.",
      );
    } finally {
      setPending(false);
    }
  };
  const connecting = connection.status === "connecting";
  const row = useRef<HTMLElement>(null);
  const address =
    connection.transport === "stdio"
      ? `Runs on this computer · ${connection.command}`
      : new URL(connection.serverUrl).host;
  const needsLaunch =
    connection.transport === "stdio" &&
    !connection.enabled &&
    connection.status !== "connected";
  return (
    <article
      ref={row}
      tabIndex={-1}
      data-connection-id={connection.id}
      className="connection-row"
      aria-label={connection.name}
    >
      <div className="connection-summary">
        {connection.transport === "stdio" ? (
          <span className="connection-logo" aria-hidden="true">
            <Icon name="integrations" size={20} />
          </span>
        ) : (
          <ConnectionLogo
            serverUrl={connection.serverUrl}
            githubAvatarId={connection.origin?.avatarId}
          />
        )}
        <div className="connection-identity">
          <strong>{connection.name}</strong>
          <span
            title={
              connection.transport === "stdio" ? address : connection.serverUrl
            }
          >
            {address}
          </span>
        </div>
        <Switch
          checked={connection.enabled}
          aria-label={`Let Lumen use ${connection.name}`}
          title={
            needsLaunch
              ? "Connect first, then turn this on"
              : "Let Lumen use this service"
          }
          disabled={pending || connecting || needsLaunch}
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
            · {connection.toolCount}{" "}
            {connection.toolCount === 1 ? "tool" : "tools"}
            {connection.skillCount === null
              ? " · Couldn’t load skills"
              : connection.skillCount !== undefined &&
                ` · ${connection.skillCount} ${connection.skillCount === 1 ? "skill" : "skills"}`}{" "}
            · {connection.enabled ? "Lumen can use it" : "Turned off"}
          </span>
        )}
      </div>
      {connection.status === "connected" && connection.skillCount === null && (
        <p className="connections-hint">
          To load its skills again, turn this service off and back on. Your
          sign-in stays saved.
        </p>
      )}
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
          className="connection-connect"
          disabled={pending}
          onClick={() => void run(() => service.connect(connection.id))}
        >
          {connection.status === "needs_auth" &&
          connection.transport !== "stdio" &&
          connection.authentication.type === "oauth"
            ? "Sign in"
            : "Connect"}
        </Button>
      )}
      {(connection.status === "connected" ||
        connecting ||
        (connection.transport === "stdio" &&
          connection.status === "error")) && (
        <Button
          variant="secondary"
          onClick={() =>
            void run(() =>
              connecting
                ? service.enable(connection.id, false)
                : service.disconnect(connection.id),
            )
          }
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
  const { name, transport } = draft;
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
              "Could not save the connection. Check that Lumen can use your computer’s secure storage, then try again.",
            );
          })
          .finally(() => setSaving(false));
      }}
    >
      {error && <Notice tone="error" message={error} />}
      <h4 tabIndex={-1}>
        {connection
          ? "Edit connection"
          : listing
            ? `Add ${listing.name}`
            : "Add your own service"}
      </h4>
      {listing && (
        <div className="connection-review">
          <div className="connection-summary">
            <ConnectionLogo
              serverUrl={listing.serverUrl}
              githubAvatarId={listing.origin?.avatarId}
            />
            <strong>
              {listing.origin ? "Listed on GitHub" : "Featured service"}
            </strong>
          </div>
          {listing.origin && <bdi>{listing.origin.serverName}</bdi>}
          <bdi>{listing.serverUrl}</bdi>
          <p>
            Check the address and sign-in method before you share a password or
            token. Only connect services you trust.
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
            onChange={(event) =>
              setDraft({ ...draft, name: event.target.value })
            }
            placeholder="Connection name"
            disabled={saving}
          />
        )}
      </Field>
      {!listing && (
        <Field label="Connect to">
          {(control) => (
            <Select<typeof transport>
              {...control}
              name="transport"
              disabled={saving}
              value={transport}
              options={[
                { value: "streamable-http", label: "A web address" },
                { value: "stdio", label: "A program on this computer" },
              ]}
              onValueChange={(transport) => {
                setError(null);
                setDraft({
                  ...draft,
                  transport,
                  remote: { ...draft.remote, token: "" },
                  local: { ...draft.local, environment: "" },
                });
              }}
            />
          )}
        </Field>
      )}
      {transport === "stdio" ? (
        <StdioFields
          draft={draft.local}
          saving={saving}
          onChange={(local) => setDraft({ ...draft, local })}
        />
      ) : (
        <RemoteFields
          draft={draft.remote}
          saving={saving}
          custom={!listing}
          connection={
            connection?.transport === "streamable-http" ? connection : undefined
          }
          onChange={(remote) => setDraft({ ...draft, remote })}
        />
      )}
      <p className="connections-hint">
        {connection
          ? transport === "stdio"
            ? "Changing the command, arguments or folder clears saved variables and approvals. New variables need your approval again."
            : "Changing the address or how you sign in clears the saved sign-in and approvals."
          : "After you save, connect the service and turn it on. Lumen can’t use it until then."}
      </p>
      <div className="settings-form-actions">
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

function RemoteFields({
  draft,
  onChange,
  custom,
  connection,
  saving,
}: {
  draft: RemoteDraft;
  onChange: (next: RemoteDraft) => void;
  custom: boolean;
  connection?: Extract<ConnectionInfo, { transport: "streamable-http" }>;
  saving: boolean;
}) {
  const { url, auth, clientId, metadataUrl, port, token } = draft;
  function changeDraft<K extends keyof RemoteDraft>(
    key: K,
    value: RemoteDraft[K],
  ) {
    onChange({ ...draft, [key]: value });
  }
  return (
    <>
      {custom && (
        <Field
          label="Web address"
          description="Copy this from the service’s setup instructions. It starts with https://, or http:// for a service on this computer."
        >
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
      )}
      <Field label="Sign-in method">
        {(control) => (
          <Select<typeof auth>
            {...control}
            value={auth}
            disabled={saving}
            onValueChange={(auth) => onChange({ ...draft, auth, token: "" })}
            options={[
              { value: "oauth", label: "Sign in with your browser" },
              { value: "bearer", label: "Access token" },
              { value: "none", label: "No sign-in needed" },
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
                connection?.authentication.type === "bearer" &&
                connection.serverUrl === url.trim()
                  ? "Leave blank to keep saved token"
                  : "Paste your access token"
              }
              disabled={saving}
            />
          )}
        </Field>
      )}
      {auth === "oauth" && (
        <Disclosure summary="Advanced sign-in settings (optional)">
          <p className="connections-hint">
            Most services don’t need these. Fill them in only if the setup
            instructions ask for them.
          </p>
          <Field label="Client ID">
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
          <Field label="Client metadata address">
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
              Redirect address: http://127.0.0.1:{port}/oauth/callback/
              {connection.id}
            </p>
          )}
        </Disclosure>
      )}
    </>
  );
}

function StdioFields({
  draft,
  onChange,
  saving,
}: {
  draft: StdioDraft;
  onChange: (next: StdioDraft) => void;
  saving: boolean;
}) {
  return (
    <>
      <p className="connections-hint">
        This program can read and change your files. You’ll review the command
        before it starts.
      </p>
      <Field
        label="Command"
        description="The program’s name or full path. Keep passwords and keys out of the command and arguments."
      >
        {(control) => (
          <TextInput
            {...control}
            name="command"
            value={draft.command}
            required
            spellCheck={false}
            disabled={saving}
            placeholder="node"
            onChange={(event) =>
              onChange({ ...draft, command: event.target.value })
            }
          />
        )}
      </Field>
      <Field
        label="Arguments"
        description="One argument per line. Paths with spaces don’t need quotes."
      >
        {(control) => (
          <Textarea
            {...control}
            name="args"
            rows={3}
            value={draft.args}
            spellCheck={false}
            disabled={saving}
            placeholder="/path/to/server.js"
            onChange={(event) =>
              onChange({ ...draft, args: event.target.value })
            }
          />
        )}
      </Field>
      <Disclosure summary="Folder and environment variables (optional)">
        <Field label="Folder to run in">
          {(control) => (
            <TextInput
              {...control}
              name="cwd"
              value={draft.cwd}
              spellCheck={false}
              disabled={saving}
              placeholder="/path/to/project"
              onChange={(event) =>
                onChange({ ...draft, cwd: event.target.value })
              }
            />
          )}
        </Field>
        <Field
          label="Environment variables"
          description="One NAME=value per line. Values are encrypted when saved. Leave blank to keep existing variables for the same command."
        >
          {(control) => (
            <Textarea
              {...control}
              name="environment"
              rows={3}
              value={draft.environment}
              spellCheck={false}
              disabled={saving}
              autoComplete="off"
              placeholder="API_KEY=value"
              onChange={(event) =>
                onChange({ ...draft, environment: event.target.value })
              }
            />
          )}
        </Field>
      </Disclosure>
    </>
  );
}
