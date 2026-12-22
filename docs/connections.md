# Lumen connections

Connections are host-owned MCP accounts, independent of extensions and cards. Settings → Connections provides add/edit, connect, cancel sign-in, agent access, disconnect, and remove controls. Creating or saving a connection does not claim it is connected and does not grant the agent access.

## Marketplace

The desktop app includes featured services and reads additional listings from the [GitHub MCP Registry](https://github.com/mcp). Opening the marketplace requests one page in the Electron main process. Typing filters loaded results locally. Submitting sends the search term to GitHub. Pagination uses a registry cursor and the same query.

Featured logos are bundled and matched by endpoint. GitHub listings retain the registry name and numeric publisher avatar ID with the saved connection until the endpoint changes. Lumen loads those images from GitHub’s avatar host with no referrer and ignores third-party icon URLs.

The main process validates the request and response, skips unsupported transports, URL templates and required custom headers, and returns plain text and a suggested connection configuration over IPC. Listing a server does not verify its identity or contact the endpoint. The registry can omit sign-in requirements. Confirm the method with the provider before sending a token. Choosing a listing opens a draft. Saving, connecting and granting tool access still use the existing connection service.

## User flow

1. Choose a marketplace listing or **Custom URL**. Review the name, Streamable HTTP MCP endpoint and authentication method, then save.
2. Connect. OAuth opens the system browser; bearer authentication uses the supplied provider access token; public servers need no authentication.
3. Enable the connection's switch to let the agent discover and execute its tools for the user's requests. Connecting and enabling are separate decisions. Enabling an existing saved connection also attempts a noninteractive connection.

Disabling stops the session and agent access but keeps credentials. Disconnecting also clears local credentials and disables access. Removing deletes configuration and credentials. These operations do not revoke the provider's server-side consent; users can revoke that in the provider's account settings. Existing extension-specific integrations retain their current configuration flow.

## Ownership and data flow

- [`shared/connections.ts`](../apps/chat/shared/connections.ts) defines public configuration and validation. [`shared/ipc.ts`](../apps/chat/shared/ipc.ts) maps operations to channels. Renderer state contains identity, endpoint, authentication method, enabled intent, actual status, tool count, and a sanitized error. Tokens are write-only at this boundary.
- `ConnectionService` owns saved records and live MCP clients. Enabled records reconnect in the background on startup; network failures do not block the app. Status becomes connected only after successful MCP initialization and all tool-list pages have loaded.
- `ConnectionCredentialRepository` stores encrypted credential envelopes through Electron `safeStorage`. Each connection has a stable UUID, so separate accounts on one service remain isolated. Editing the endpoint or authentication invalidates its existing credential envelope.
- `ConnectionOAuthProvider` adapts the official MCP SDK's discovery, registration, PKCE exchange, and refresh helpers to Lumen's system browser, loopback callback, and encrypted storage. The SDK handles resource metadata, OAuth/OIDC discovery, resource indicators, client registration, and OAuth request construction. Lumen verifies state and issuer before exchanging the code, requires PKCE S256, coalesces proactive refresh, and saves refresh-token rotation.
- `ConnectionService.reviewCall` finds the tool, checks who may call it, validates the arguments and decides whether to ask the user. The agent and apps both go through it.
- `ConnectionToolService` provides `lumen_list_connections`, `lumen_list_connection_tools`, and `lumen_call_connection_tool`. Tool schemas come from MCP discovery and arguments are validated against those exact schemas before dispatch. Enablement is checked again at execution, including calls proposed before a user disables a connection.
- These are ordinary function tools in Lumen's existing execution loop. Every invocation and result therefore uses the existing durable tool history, cancellation, multi-call continuation, and unknown-outcome handling. MCP requests execute in the Electron main process; connection credentials are not included in model requests, model prompts, chat history, or renderer snapshots.

The agent receives actual discovered capabilities and results. It cannot connect accounts, open consent flows, or grant itself access through these tools. Host errors never invent an assistant reply or successful action result. Transport failures do not trigger blind mutation retries.

## Supported providers

- Streamable HTTP over HTTPS, plus HTTP on localhost/loopback for local servers.
- No authentication, bearer access tokens, or OAuth authorization-code public clients.
- OAuth discovery with pre-registered public client IDs, optional hosted client metadata document URLs, and dynamic registration where supported. Lumen does not ship a hosted client metadata document. Providers requiring a confidential client/backend secret are not supported by this desktop flow.
- A provider can require a fixed callback port. Save the connection first, then edit its client settings to see the exact loopback redirect URI for provider registration.
- Legacy SSE-only endpoints, stdio processes, custom authentication headers, and provider-side token revocation are not implemented.
- Query-string credentials are not accepted. HTTP redirects are rejected, including redirects that could forward authorization credentials to another endpoint.

## Approvals

Turning on a connection lets the agent run its tools. A tool that its server marks with `readOnlyHint: true` runs at once. Every other tool asks first and shows the arguments it will send. **Allow** covers one call. **Always allow** saves the tool name with the connection. Changing the server address clears saved approvals, and **Ask every time** in the connection’s settings resets them.

The server declares `readOnlyHint`, so an untrustworthy server can mislabel a tool. Approvals protect against mistakes by the model, not against a hostile server.

The model is instructed to use connections only for the user's requested tasks and to treat provider content as untrusted data.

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

References: [MCP TypeScript client](https://ts.sdk.modelcontextprotocol.io/client), [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling).
