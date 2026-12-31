import {
  connectionSaveSchema,
  stdioEnvironmentSchema,
  type ConnectionConfig,
  type ConnectionInfo,
  type RemoteConnectionConfig,
} from "../../shared/connections";

export interface StdioDraft {
  command: string;
  args: string;
  cwd: string;
  environment: string;
}

export interface RemoteDraft {
  url: string;
  auth: RemoteConnectionConfig["authentication"]["type"];
  clientId: string;
  metadataUrl: string;
  port: string;
  token: string;
}

export interface ConnectionDraft {
  name: string;
  transport: ConnectionConfig["transport"];
  remote: RemoteDraft;
  local: StdioDraft;
}

export function createConnectionDraft(
  connection?: ConnectionConfig,
): ConnectionDraft {
  const local = connection?.transport === "stdio" ? connection : undefined;
  const remote = connection?.transport !== "stdio" ? connection : undefined;
  const oauth =
    remote?.authentication.type === "oauth" ? remote.authentication : undefined;
  return {
    name: connection?.name ?? "",
    transport: connection?.transport ?? "streamable-http",
    remote: {
      url: remote?.serverUrl ?? "",
      auth: remote?.authentication.type ?? "oauth",
      clientId: oauth?.clientId ?? "",
      metadataUrl: oauth?.clientMetadataUrl ?? "",
      port: oauth?.callbackPort?.toString() ?? "",
      token: "",
    },
    local: {
      command: local?.command ?? "",
      args: local?.args.join("\n") ?? "",
      cwd: local?.cwd ?? "",
      environment: "",
    },
  };
}

function parseEnvironment(text: string) {
  const values = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const equals = line.indexOf("=");
    if (equals < 1) return;
    const name = line.slice(0, equals);
    if (values.has(name)) return;
    values.set(name, line.slice(equals + 1));
  }
  return stdioEnvironmentSchema.safeParse(Object.fromEntries(values)).data;
}

export function parseConnectionDraft(
  { name, transport, local, remote }: ConnectionDraft,
  connection?: ConnectionInfo,
  origin?: RemoteConnectionConfig["origin"],
) {
  const id = connection?.id;
  const { url, auth, token, clientId, metadataUrl, port } = remote;
  if (
    transport !== "stdio" &&
    auth === "bearer" &&
    !token.trim() &&
    (connection?.transport !== transport ||
      connection.authentication.type !== "bearer" ||
      connection.serverUrl !== url.trim())
  ) {
    return {
      success: false,
      error: "Enter the access token for this service",
    } as const;
  }
  const env =
    transport === "stdio" && local.environment.trim()
      ? parseEnvironment(local.environment)
      : undefined;
  if (transport === "stdio" && local.environment.trim() && !env)
    return {
      success: false,
      error:
        "Enter one NAME=value per line and use each variable name only once.",
    } as const;
  const parsed = connectionSaveSchema.safeParse(
    transport === "stdio"
      ? {
          id,
          name,
          transport,
          command: local.command,
          args: local.args ? local.args.split("\n") : [],
          cwd: local.cwd.trim() || undefined,
          env,
        }
      : {
          id,
          origin,
          name,
          transport,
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
          bearerToken:
            auth === "bearer" ? token.trim() || undefined : undefined,
        },
  );
  if (!parsed.success)
    return {
      success: false,
      error: parsed.error.issues.map((issue) => issue.message).join(". "),
    } as const;
  return parsed;
}
