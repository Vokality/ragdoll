# Authentication and access

Check which sign-in method your MCP server supports. Lumen handles authentication on your computer and keeps access and refresh tokens out of model requests.

## Supported connections

| Requirement        | Support                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Transport          | Streamable HTTP for URLs or stdio for local commands                                                                                    |
| Server URL         | HTTPS, with plain HTTP allowed only for localhost and loopback addresses                                                                |
| URL authentication | None, a bearer access token, or OAuth authorization code with a public client                                                           |
| OAuth registration | A pre-registered public client ID, dynamic registration if the provider supports it, or an optional hosted client metadata document URL |
| Callback           | Local loopback, optionally on a fixed port                                                                                              |

Lumen doesn't support legacy SSE-only endpoints, custom authentication headers or confidential clients that need a backend secret. Server URLs can't contain embedded credentials, a query string, or a fragment. Lumen doesn't follow HTTP redirects, so enter the final MCP endpoint.

## Local credentials

For a [local command](./index.md#custom-servers), put secrets in **Environment variables**. Lumen encrypts the values. The command, arguments and working directory are visible in Settings. Leaving the variables blank keeps the saved values for the same command. Changing the executable, arguments or directory clears them. Replacing variables requires you to approve the command again.

## OAuth setup

For OAuth, set **Sign-in method** to **Sign in with your browser**. If the provider supports discovery and dynamic client registration, save the connection and choose **Connect**.

If the provider requires you to register an application first, follow these steps.

1. Register a public desktop client with the provider.
2. Expand **Advanced sign-in settings (optional)** and enter the public **Client ID**.
3. If the provider requires a fixed port, enter it in **Callback port**.
4. Save the connection. If you set a fixed port, choose **Edit** and expand the advanced settings again. Copy the **Redirect address** and register it with the provider.
5. Choose **Connect** and approve the access request in your system browser.

Lumen uses the authorization code flow with PKCE (S256). It checks the callback's state and issuer, exchanges the code for tokens, encrypts them, and refreshes them when needed. Lumen doesn't host a client metadata document of its own; only enter a metadata URL if your client registration has one.

The [MCP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) has the protocol details.

## Bearer tokens and public servers

For bearer authentication, choose **Access token** and paste the token the service gave you. Lumen stores it encrypted and never shows it again in Settings. Replace it when it expires or is revoked.

Choose **No sign-in needed** only if the service accepts requests without credentials.

## Data and consent

Credentials stay in Lumen's encrypted storage. Results from remote tools become part of the conversation, which is sent to your model provider (OpenAI or xAI). Only connect accounts and grant access you're comfortable using through Lumen.

Disconnecting deletes the credentials on your computer but doesn't revoke the access you granted the provider. Revoke it in the provider's account settings if you need to. The agent can't sign in or turn on its own access to a connection.

If a network error leaves an action's outcome unknown, check the provider before asking for the action again. Lumen doesn't retry changes to remote services automatically.
