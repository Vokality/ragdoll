# Connect an MCP service

Use the Model Context Protocol (MCP) to give Lumen access to tools in another service. You choose which accounts to connect and when Lumen can use them.

## Add a connection

1. Open **Settings → Connections**. The MCP marketplace opens if you have no saved connections. Otherwise choose **Add connection**.
2. Browse featured services or type a name to filter the current list. Press **Search** or Enter to search the [GitHub MCP Registry](https://github.com/mcp). **Load more** shows another page.
3. Select a service to fill in its name and address. Check the domain and [sign-in method](./authentication.md) against the provider’s instructions. Registry listings can come from third parties. Only enter a token if you trust the server.
4. Choose **Save connection**, then **Connect** or **Sign in / connect**. For OAuth, complete sign-in in your system browser.
5. Turn on the switch beside the saved service when you want Lumen to use it.

> Agent access covers every tool on this connection. Lumen can run them without asking again. Turning access off won’t undo completed actions.

Saving, connecting, and granting agent access are three separate steps. A working connection shows how many tools it found. If connecting fails, Settings shows the error and the connection doesn't appear as connected.

<img class="app-shot" src="../public/screenshots/lumen-marketplace.png" width="450" height="720" alt="The MCP marketplace with search, featured services and the Custom URL option.">

### Custom servers

Choose **Custom URL** to add an unlisted service, a local server or another account. Enter a name and the provider’s Streamable HTTP MCP endpoint. Select the authentication method and save.

### What search shares

Opening the marketplace loads public listings and publisher avatars from GitHub. Featured logos are bundled with Lumen. A logo doesn’t verify a server’s identity. Typing filters loaded services on your device. Submitting a search sends the query to GitHub. Keep credentials out of the search box. You can still browse featured services or enter a custom URL if the registry is unavailable.

## Use a connected service

For a connected task manager, try asking about your list.

> What is on my personal to-do list?

The agent looks up the available connections, reads their tool lists, and calls the right tool, making more calls for follow-up requests. Every call and result is saved in the conversation history, so the agent can check what it already ran.

MCP services only provide tools; they don't get a card in Lumen. If you want an interactive panel, write a [Ragdoll extension](../extensions/index.md).

## Manage access

| Control                 | Effect                                                             |
| ----------------------- | ------------------------------------------------------------------ |
| Agent access switch off | Ends the session and blocks the agent. Saved credentials are kept. |
| Disconnect              | Blocks the agent and deletes the local credentials.                |
| Remove                  | Deletes the connection and its credentials.                        |

Connections with agent access on reconnect when Lumen starts. If the provider asks you to sign in again, reconnect from Settings. Changing a connection's endpoint or authentication discards its old credentials.

[Authentication and access](./authentication.md) covers what providers need to support.
