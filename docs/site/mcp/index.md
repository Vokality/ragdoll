# Connect an MCP service

Use the Model Context Protocol (MCP) to give Lumen access to tools and skills in another service. You choose which accounts to connect and when Lumen can use them.

## Add a connection

1. Open **Settings → Connections**. **Find a service** opens if you have no saved connections. Otherwise choose **Add connection**.
2. Browse featured services or type a name to filter the current list. Press **Search** or Enter to search the [GitHub MCP Registry](https://github.com/mcp). **Load more** shows another page.
3. Select a service to fill in its name and address. Check the domain and [sign-in method](./authentication.md) against the provider’s instructions. Registry listings can come from third parties. Only enter a token if you trust the server.
4. Choose **Save connection**, then **Connect**. A connection whose sign-in expired shows **Sign in** instead. For OAuth, complete sign-in in your system browser.
5. Turn on the switch beside the saved service when you want Lumen to use it.

> Agent access covers every tool on this connection. Lumen asks before it runs a tool that can change something. Turning access off won’t undo completed actions.

Saving, connecting, and granting agent access are three separate steps. A working connection shows how many tools it found and how many skills the service lists, if it supports skills. If connecting fails, Settings shows the error and the connection doesn't appear as connected.

<img class="app-shot" src="../public/screenshots/lumen-marketplace.png" width="450" height="720" alt="The list of MCP services with search, featured services and the option to add your own.">

### Custom servers

Choose **Add your own**, enter a name and set **Connect to** to match the transport your provider specifies.

- **A web address** uses Streamable HTTP. Enter the MCP endpoint and select the [sign-in method](./authentication.md).
- **A program on this computer** uses stdio. It starts a program on your computer. Enter the executable in **Command**. Put each argument on its own line, including paths with spaces. Leave out shell quotes. If the program needs a working directory or environment variables, expand the optional settings. Enter one `NAME=value` per line.

Choose **Save connection**, then connect. Review the exact command before allowing it to run. Only approve programs you trust with your files. Lumen may start the program twice while connecting and restart it when agent access is on.

### What search shares

Opening the marketplace loads public listings and publisher avatars from GitHub. Featured logos are bundled with Lumen. A logo doesn’t verify a server’s identity. Typing filters loaded services on your device. Submitting a search sends the query to GitHub. Keep credentials out of the search box. You can still browse featured services or add a custom server if the registry is unavailable.

## Use a connected service

For a connected task manager, try asking about your list.

> What is on my personal to-do list?

The agent looks up the available connections, reads their tool lists, and calls the right tool. Lumen saves the results of these actions in the conversation so the agent can check what it already ran.

### Use a skill

A [skill](https://modelcontextprotocol.io/extensions/skills/overview) gives Lumen instructions for a particular task. Once a connection has agent access, its skills are available automatically. Ask for the task in your own words. You can also name the connection and give Lumen a specific skill URI, even if the service doesn’t list it.

Lumen shares the skill names, descriptions and addresses with your model provider. It reads instructions and reference files only when needed for the task. Chat history records which files Lumen read and leaves out their contents.

Skills give Lumen no extra tool permissions. Lumen asks before switching to another service’s skills in the same reply or using a nested skill separately.

### Approve an action

Before a tool changes something, Lumen shows the details it will send. **Allow** runs it once. **Always allow** stops asking about that tool. To undo that, open the connection in Settings and choose **Ask every time**. Tools that the service marks as read-only run without asking. The service makes that claim itself, so only connect services you trust.

### Apps from a service

Some services include a small app, such as a map or a form, that opens in the conversation. It runs in a separate frame that can’t see your messages, files or other apps, and it can only contact addresses the service lists. The app can use the service’s own tools and asks for the same approvals. It can also suggest a message, which you send yourself, and tell the model what you selected.

Apps don’t get a card in the toolbar. For that, write a [Ragdoll extension](../extensions/index.md).

## Manage access

| Control                 | Effect                                                                      |
| ----------------------- | --------------------------------------------------------------------------- |
| Agent access switch off | Ends the session and blocks the agent. Saved credentials are kept.          |
| Disconnect              | Deletes credentials, saved variables and permission to run a local command. |
| Remove                  | Deletes the connection and its credentials.                                 |

Connections with agent access on reconnect when Lumen starts, when your computer wakes or comes back online, and when Lumen next uses them. If the provider asks you to sign in again, Lumen tells you in chat. Sign in from Settings. Changing a connection's endpoint or authentication discards its old credentials.

[Authentication and access](./authentication.md) covers what providers need to support.
