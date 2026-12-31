# Lumen connections

Connections are host-owned MCP accounts, independent of extensions and cards. Settings → Connections provides add/edit, connect, cancel sign-in, agent access, disconnect, and remove controls. Creating or saving a connection does not claim it is connected and does not grant the agent access.

## Marketplace

The desktop app includes featured services and reads additional listings from the [GitHub MCP Registry](https://github.com/mcp). Opening the marketplace requests one page in the Electron main process. Typing filters loaded results locally. Submitting sends the search term to GitHub. Pagination uses a registry cursor and the same query.

Featured logos are bundled and matched by endpoint. GitHub listings retain the registry name and numeric publisher avatar ID with the saved connection until the endpoint changes. Lumen loads those images from GitHub’s avatar host with no referrer and ignores third-party icon URLs.

The main process validates the request and response, skips unsupported transports, URL templates and required custom headers, and returns plain text and a suggested connection configuration over IPC. Listing a server does not verify its identity or contact the endpoint. The registry can omit sign-in requirements. Confirm the method with the provider before sending a token. Choosing a listing opens a draft. Saving, connecting and granting tool access still use the existing connection service.

## User flow

1. Choose a listed service or **Add your own**. For Streamable HTTP, review the URL and authentication method. For stdio, enter the executable, arguments and any required working directory or environment variables. Save the connection.
2. Connect. OAuth opens the system browser. Local commands require approval in a native dialog before the first launch.
3. Enable the connection's switch to let the agent discover and execute its tools for the user's requests. Connecting and enabling are separate decisions. Enabling an existing saved connection also attempts a noninteractive connection.

Disabling stops the session or local process and keeps credentials. Disconnecting also clears credentials, saved environment variables and permission to launch the program. Removing deletes the configuration as well. To revoke a remote grant, use the provider’s account settings.

## Local commands

Choose **Add your own**, then set **Connect to** to **A program on this computer** (stdio). Enter the executable separately from its arguments. Put each argument on its own line, without shell quoting. Put secrets in **Environment variables**, one `NAME=value` per line. Lumen stores the command, arguments and working directory as ordinary settings.

Review the program before allowing it to run with your account’s permissions. The SDK may start a short-lived process to negotiate the protocol before starting the session. Enabled commands can restart without a network connection. Changing the executable, arguments or working directory discards the saved environment. Changing any of these fields or replacing the environment requires fresh approval and turns agent access off.

## Ownership and data flow

- [`shared/connections.ts`](../apps/chat/shared/connections.ts) defines separate URL and command configurations. [`shared/ipc.ts`](../apps/chat/shared/ipc.ts) maps operations to channels. Tokens and environment variables are write-only at this boundary.
- `ConnectionService` owns saved records and live MCP clients. Enabled records reconnect in the background on startup. The [MCP TypeScript SDK](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions.html) negotiates the protocol version. Lumen marks a connection ready when negotiation and discovery succeed. It lists tools only when the server advertises them.
- `ConnectionCredentialRepository` stores encrypted credential envelopes through Electron `safeStorage`. Each connection has a stable UUID, so separate accounts on one service remain isolated. Editing the endpoint or authentication invalidates its existing credential envelope.
- `ConnectionOAuthProvider` adapts the official MCP SDK to Lumen's system browser, loopback callback and encrypted storage. The SDK handles discovery, registration, callback issuer validation and token exchange. Lumen checks state, requires PKCE S256, coalesces proactive refresh and saves rotated refresh tokens.
- `ConnectionService.reviewCall` finds the tool, checks who may call it, validates the arguments and decides whether to ask the user. The agent and apps both go through it.
- `ConnectionToolService` provides `lumen_list_connections`, `lumen_list_connection_tools`, and `lumen_call_connection_tool`. Tool schemas come from MCP discovery and arguments are validated against those exact schemas before dispatch. Enablement is checked again at execution, including calls proposed before a user disables a connection.
- These are ordinary function tools in Lumen's existing execution loop. Every invocation and result therefore uses the existing durable tool history, cancellation, multi-call continuation, and unknown-outcome handling. MCP requests execute in the Electron main process; connection credentials are not included in model requests, model prompts, chat history, or renderer snapshots.

The agent receives actual discovered capabilities and results. It cannot connect accounts, open consent flows, or grant itself access through these tools. Host errors never invent an assistant reply or successful action result. Transport failures do not trigger blind mutation retries.

## Supported providers

- The [standard MCP transports](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports) are stdio and Streamable HTTP. Remote servers require HTTPS. Localhost and loopback servers can use HTTP.
- No authentication, bearer access tokens, or OAuth authorization-code public clients.
- OAuth discovery with pre-registered public client IDs, optional hosted client metadata document URLs, and dynamic registration where supported. Lumen does not ship a hosted client metadata document. Providers requiring a confidential client/backend secret are not supported by this desktop flow.
- A provider can require a fixed callback port. Save the connection first, then edit its client settings to see the exact loopback redirect URI for provider registration.
- Streamable HTTP accepts JSON and streamed SSE responses. Separate legacy SSE endpoints, custom authentication headers and provider-side token revocation are unsupported.
- Query-string credentials are not accepted. HTTP redirects are rejected, including redirects that could forward authorization credentials to another endpoint.

## Approvals

Turning on a connection lets the agent run its tools. A tool that its server marks with `readOnlyHint: true` runs at once. Every other tool asks first and shows the arguments it will send. **Allow** covers one call. **Always allow** saves the tool name with the connection. Changing the server address clears saved approvals, and **Ask every time** in the connection’s settings resets them.

The server declares `readOnlyHint`, so an untrustworthy server can mislabel a tool. Approvals protect against mistakes by the model, not against a hostile server.

The model is instructed to use connections only for the user's requested tasks and to treat provider content as untrusted data.

## Skills

Lumen uses the [MCP Skills extension](https://modelcontextprotocol.io/extensions/skills/overview) over both transports. When a server advertises resources and `io.modelcontextprotocol/skills`, the SDK’s `SkillsClient` pages through `skills/list`. Settings shows the number of listed skills. A listing failure leaves the other connection tools available.

For each turn, the model receives a bounded catalog of names, descriptions and skill URIs grouped by enabled connection. Each connection gets a share of the available space. The model can search larger catalogs by passing `skillQuery` to `lumen_list_connections`. The connection ID and URI identify a skill even if several servers publish identical names or URIs. A direct URI absent from the listing goes through `skills/get`.

Agent access on the connection covers ordinary skill reads. The model calls `lumen_load_skill` to read the relevant `SKILL.md` and `lumen_read_skill_reference` for individual text files as needed. For long files, it can pass the returned `nextOffset` as `offset` to continue reading the same text. Lumen holds the entry for that model session. The SDK resolves paths, checks membership, size and digest, and verifies the instructions’ frontmatter. A mismatch discards the content and triggers a fresh lookup. Dynamic skills have no file digests and the SDK still checks frontmatter.

Remote content is untrusted. Lumen ignores tool grants in frontmatter, runs no bundled scripts and treats a nested `SKILL.md` as supporting text. The [extension’s consent rules](https://github.com/modelcontextprotocol/ext-skills/blob/main/specification/beta/skills.mdx#security-considerations) apply when activating a nested skill separately or reading from a different server while using a skill. These actions need one-time consent and cannot run unattended. Chat history records which files were read. The file contents stay in the current model session.

## Apps

Lumen is a host for [MCP Apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx), version 2026-01-26. It declares the `io.modelcontextprotocol/ui` client extension. When a tool names a `ui://` resource in `_meta.ui.resourceUri`, its result opens that page in the conversation.

```mermaid
flowchart LR
  Tool[Tool result with a ui:// address] --> View[Saved conversation view]
  View --> Service[ConversationAppService]
  Service -->|resources/read| Server[MCP server]
  Service -->|HTML and policy| Frame[lumen-app:// frame]
  Frame -->|JSON-RPC messages| Bridge[AppBridge in the renderer]
  Bridge -->|typed IPC| Service
  Service -->|review, approve, call| Server
```

- The conversation saves the tool name, address, arguments and result. The page itself stays in memory and is fetched again after a restart. Without a connection, the view says what to do and opens once the connection is back.
- When a result has text for the model and structured data for the app, the model gets only the text.
- Each view has its own `lumen-app://<view ID>` origin. Its content policy blocks every address except plain `https` and `wss` origins listed in the resource’s `_meta.ui.csp`. Frames cannot open windows, navigate Lumen, download files, use the preload API or get device permissions.
- An app can call tools and read resources on its own server only. Tools without `"app"` in `_meta.ui.visibility` are refused. Tools without `"model"` are hidden from the agent. Approvals work as they do for the agent.
- `ui/open-link` accepts HTTPS addresses, and `ui/message` fills the message field for the user to send. Both need a recent click or key press.
- `ui/update-model-context` replaces the app’s entry in the [context sent with each turn](./extension-conversation.md#live-context).
- Apps are always shown inline, between 80 and 600 pixels high. Fullscreen, picture-in-picture, host style variables, device permissions and streamed partial tool input are not supported. MCP elicitation is not supported either.

## Verification

An Electron test opens a real app page in its sandbox. It checks messages, approvals, focus, blocked addresses, navigation, popups, permissions and separation between two apps.

Tests exercise the real MCP client SDK against an HTTP OAuth/MCP fixture, including discovery, authorization-code PKCE exchange, resource/scope parameters, callback state and issuer rejection, token refresh rotation, schema validation, pagination, and restoration without another browser login. Service tests cover encrypted/public boundaries, disconnect versus disable, startup failures, credential invalidation, cancellation before removal, and execution-time access checks. The Electron browser fixture verifies the Settings form, actual pending/connected states, explicit access toggle, compact layout, confirmation, and subscription cleanup.

The SDK server fixtures exercise authenticated Streamable HTTP and a real stdio child process. Tests check tool discovery on reconnect, local launch approval, process cleanup and connections that offer resources without tools. Skill tests cover paginated discovery, URI lookup, approval, lazy reads, verification failures, isolation between connections and the next turn’s history.

See the [MCP TypeScript client](https://ts.sdk.modelcontextprotocol.io/v2/clients/connect.html), [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) and [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling) documentation.
