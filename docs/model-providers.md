# Lumen model providers

Lumen supports OpenAI (`gpt-6.3-astra`) and Grok (`grok-4.6`), both with low reasoning effort. Choose a provider during setup or through **Settings → AI provider**. Each provider has its own encrypted local API key. Switching keeps the conversation, personal memory, extensions, and MCP connections. The selected provider is captured once per turn; a selection made while a turn is running applies to the next turn.

Existing installations retain their OpenAI key. The storage read boundary migrates the old `apiKeyEncrypted` field to `providerKeysEncrypted.openai`; that first read persists the migration and removes the old field. Setup can reuse or remove a saved provider key. Key validation checks the provider's models endpoint; it does not guarantee access to the configured model or sufficient credit.

## Boundary

`electron/services/model-provider.ts` defines the small provider facade:

- `info`: browser-safe identity, model, and key setup metadata;
- `sessions`: creates a response session for inference and memory summaries;
- `validateKey`: checks credentials against that provider;
- `createWebSearch`: returns text and validated citations through the shared search contract.

`ProviderAgentFactory` binds one provider and credential snapshot to each turn. `PersonalAgent` and `ToolCallingAgentRunner` own memory, tool execution, retries, durable history, cancellation, and event decisions. These services and their contracts do not import provider SDK types. The renderer gets ready-to-display provider status and existing chat DTOs through validated IPC, never saved secrets or protocol output.

OpenAI and Grok use the same Responses adapter through the OpenAI JavaScript SDK, with separate endpoints and credentials. Each round receives only new input from the agent. The adapter uses the SDK’s `toResponseInputItems` helper to prepare replayable output for the next tool round. It keeps encrypted reasoning inside the session and returns only messages and function calls to the agent. A new turn starts from the saved, provider-neutral conversation.

Both providers use `store: false`. OpenAI includes encrypted reasoning automatically and Lumen preserves assistant message phases. For Grok, Lumen explicitly requests encrypted reasoning and omits phases from saved history. Hosted search uses the same provider and credentials as the main turn. Numeric citation labels from xAI become source hostnames before reaching the renderer.

A reply must start within 45 seconds, plus time to upload the chat’s pictures, with two more tries. It may pause for up to 90 seconds before Lumen reports that the connection dropped. The text received so far is kept. Checking a key takes at most 15 seconds.

To add a provider, add its stable ID to `apps/chat/shared/model-provider.ts` and register a `ModelProvider` in `apps/chat/electron/services/provider-catalog.ts`. A provider with a different protocol implements the same session and search interfaces. The agent loop, extension packages, conversation persistence, and renderer do not need that provider's SDK. This boundary lives inside Lumen; it does not add dependencies to the character or extension frameworks.

## References and verification

The adapters follow [OpenAI reasoning and replay](https://developers.openai.com/api/docs/guides/reasoning), [xAI Responses and encrypted replay](https://docs.x.ai/developers/model-capabilities/text/generate-text), [xAI web search](https://docs.x.ai/developers/tools/web-search), [xAI citations](https://docs.x.ai/developers/tools/citations), and the [Grok 4.6 model contract](https://docs.x.ai/developers/models/grok-4.6).

Unit regressions exercise both adapters through the real SDK with an injected HTTP transport: endpoint and key routing, tool rounds, encrypted replay, text streaming, and search citations. Separate tests cover provider snapshots, migration, isolated key removal, and failed validation. Electron browser regressions exercise the production preload and auth IPC plus setup provider selection at compact window sizes. These fixtures do not spend API credits or prove live provider availability.
