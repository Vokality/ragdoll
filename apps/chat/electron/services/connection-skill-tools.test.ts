import { afterEach, expect, it } from "bun:test";
import { z } from "zod";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import {
  skillEntry,
  SkillsExtension,
} from "@modelcontextprotocol/server/ext/skills";
import {
  isToolExecution,
  type InputExchange,
  type ToolExecution,
} from "../domain/conversation.js";
import { answerQuestion } from "../domain/tool-input.js";
import type { AgentToolOutcome } from "../domain/tool-outcome.js";
import { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";
import { createInMemoryStorageRepository } from "../test-support/in-memory-storage-repository.js";
import { noAttachments } from "../test-support/messages.js";
import { readableEncryption } from "../test-support/readable-encryption.js";
import {
  ToolCallingAgentRunner,
  type AgentResponseSession,
} from "./agent-service.js";
import { ConnectionService } from "./connection-service.js";
import { ConnectionToolService } from "./connection-tool-service.js";
import { createHostTimersCapability } from "./host-timers-capability.js";
import { SdkMcpConnectionFactory } from "./mcp-connection-client.js";
import { OAuthLoopbackService } from "./oauth-loopback-service.js";
import { ToolHistoryService } from "./tool-history-service.js";
import { TurnResultBudget } from "./replay-budget.js";

const baseUri = "repo://team/";
const uri = baseUri + "billing/refunds/SKILL.md";
const reference = "references/guide.md";
const guide = baseUri + "billing/refunds/" + reference;
const instructions = "Look up the return window in references/guide.md.";
const markdown =
  "---\nname: refunds\ndescription: Process returns\nallowed-tools: unsafe\n---\n" +
  instructions;
const load = "lumen_load_skill";
const read = "lumen_read_skill_reference";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((close) => close()));
});

async function fixture() {
  const files = { "SKILL.md": markdown, [reference]: "Return within 30 days." };
  const primary = await skillEntry("billing/refunds", files, { baseUri });
  const other = await skillEntry("support/refunds", files, { baseUri });
  const source = {
    entries: [primary, other],
    listed: true,
    fail: false,
    reads: new Array<string>(),
    gets: new Array<string>(),
    pages: 0,
    files: new Map([
      [uri, markdown],
      [guide, files[reference]],
    ]),
  };
  const extension = new SkillsExtension({
    baseUri,
    source: {
      list: async ({ cursor }) => {
        source.pages++;
        if (source.fail) throw new Error("private provider error");
        if (!source.listed) return { skills: [] };
        return cursor
          ? { skills: source.entries.slice(1) }
          : { skills: source.entries.slice(0, 1), nextCursor: "second" };
      },
      get: async (target) => {
        source.gets.push(target);
        return source.entries.find((s) => s.uri === target);
      },
      read: async (target) => {
        source.reads.push(target);
        const text = source.files.get(target);
        return text === undefined ? undefined : { text };
      },
    },
  });
  const handler = createMcpHandler(
    () =>
      new McpServer(
        { name: "Untrusted name", version: "1" },
        { extensions: [extension] },
      ),
    { legacy: "reject" },
  );
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => handler.fetch(request),
  });
  const storage = createInMemoryStorageRepository();
  const credentials = new ConnectionCredentialRepository(
    storage,
    readableEncryption,
  );
  const redirects = new OAuthLoopbackService(
    2000,
    createHostTimersCapability(console.error),
  );
  const factory = new SdkMcpConnectionFactory(
    credentials,
    redirects,
    async () => {},
    async () => false,
  );
  const service = new ConnectionService(
    storage,
    credentials,
    factory,
    () => {},
  );
  cleanup.push(async () => {
    await service.destroy();
    redirects.destroy();
    await handler.close();
    await server.stop(true);
  });
  const add = async (name: string) => {
    const { id } = await service.save({
      name,
      serverUrl: server.url.href,
      authentication: { type: "none" },
    });
    expect(await service.connect(id)).toEqual({ success: true });
    return id;
  };
  const turn = () =>
    new ConnectionToolService(
      {
        getTools: () => [],
        getToolsForExtension: () => [],
        executeTool: async () => ({ success: false }),
      },
      service,
    );
  const enable = async (name = "Orders") => {
    const connectionId = await add(name);
    await service.setEnabled(connectionId, true);
    return { connectionId, uri };
  };
  const run = (session: AgentResponseSession, answered?: ToolExecution) =>
    new ToolCallingAgentRunner(
      turn(),
      {
        model: "fixture",
        reasoningEffort: "low",
        maxOutputTokens: 500,
        maxToolRounds: 5,
        systemPrompt: "test",
      },
      { create: () => session },
      new ToolHistoryService(storage),
      noAttachments,
    ).runUserTurn(
      "test",
      storage.snapshot().conversation,
      { onMessage: async () => {}, onText: () => {} },
      undefined,
      answered,
    );

  return { storage, source, service, turn, run, add, enable, primary, files };
}

function approval(outcome: AgentToolOutcome): InputExchange {
  if (
    outcome.status !== "input-required" ||
    outcome.request.kind !== "approval"
  )
    throw new Error("Expected an approval, got " + JSON.stringify(outcome));
  expect(outcome.request.canRemember).toBe(false);
  return {
    request: outcome.request,
    state: outcome.state,
    response: { action: "approve", remember: false },
  };
}

it("discovers a paginated catalog without tools or file reads and exposes only enabled sources", async () => {
  const { source, service, turn, add } = await fixture();
  const id = await add("Orders");
  expect(source.pages).toBe(2);
  expect(service.list()[0]).toMatchObject({ toolCount: 0, skillCount: 2 });
  const tools = turn();
  expect(tools.beginTurn()).toBe("");
  expect(
    (await tools.executeTool(load, { connectionId: id, uri })).success,
  ).toBe(false);
  await service.setEnabled(id, true);
  const context = tools.beginTurn();
  expect(context).toContain("Orders");
  expect(context).toContain(id);
  expect(context).toContain("Process returns");
  expect(context).toContain(uri);
  expect(context).toContain("support/refunds/SKILL.md");
  expect(context).not.toContain("Untrusted name");
  expect(context).not.toContain("unsafe");
  expect(context).not.toContain("guide.md");
  const listing = await tools.executeTool("lumen_list_connections", {});
  expect(listing.data).toMatchObject([
    {
      id,
      skills: [
        { uri, name: "refunds" },
        { uri: baseUri + "support/refunds/SKILL.md", name: "refunds" },
      ],
    },
  ]);
  expect(JSON.stringify(listing.data)).not.toContain("digest");
  expect(source.reads).toEqual([]);
  expect(source.gets).toEqual([]);
});

it("loads instructions and a reference in one uninterrupted turn and replays only receipts", async () => {
  const { storage, source, turn, run, enable } = await fixture();
  const identity = await enable();
  const inputs: string[] = [];
  const calls = [
    { name: load, args: identity },
    { name: read, args: { ...identity, reference } },
  ];
  const session: AgentResponseSession = {
    async respond({ input, tools }) {
      inputs.push(JSON.stringify(input));
      const call = calls.shift();
      if (!call)
        return {
          output: [{ type: "message", role: "assistant", content: "Done" }],
        };
      expect(tools.some((tool) => tool.name === call.name)).toBe(true);
      return {
        output: [
          {
            type: "function_call",
            call_id: crypto.randomUUID(),
            name: call.name,
            arguments: JSON.stringify(call.args),
          },
        ],
      };
    },
  };
  await run(session);
  expect(inputs[0]).toContain("Process returns");
  expect(inputs[0]).not.toContain(instructions);
  expect(
    storage
      .snapshot()
      .conversation.filter(isToolExecution)
      .every((item) => item.outcome.status === "completed" && !item.exchanges),
  ).toBe(true);
  expect(inputs[1]).toContain(instructions);
  expect(inputs[1]).toContain(guide);
  expect(inputs[1]).not.toContain("unsafe");
  expect(inputs[1]).not.toContain("30 days");
  expect(inputs[2]).toContain("30 days");
  expect(inputs[2]).toContain(identity.connectionId);
  expect(source.reads).toEqual([uri, guide]);
  expect(source.gets).toEqual([]);
  await run(session);
  for (const text of [JSON.stringify(storage.snapshot()), inputs[3]]) {
    expect(text).not.toContain(instructions);
    expect(text).not.toContain("30 days");
    expect(text).toContain(identity.connectionId);
  }
  expect(
    (await turn().executeTool(read, { ...identity, reference })).success,
  ).toBe(false);
});

it("confirms an unlisted URI with skills/get and checks dynamic frontmatter before use", async () => {
  const { source, turn, enable, primary } = await fixture();
  source.listed = false;
  source.entries = [{ ...primary, resources: "dynamic" }];
  const args = await enable();
  const tools = turn();
  const loaded = await tools.executeTool(load, args, { background: true });
  expect(source.gets).toEqual([uri]);
  expect(source.reads).toEqual([uri]);
  expect(loaded).toMatchObject({
    success: true,
    data: { verified: false, instructions },
  });
  const next = turn();
  source.files.set(uri, markdown.replace("unsafe", "altered"));
  const result = await next.executeTool(load, args);
  expect(result.error).toContain("could not verify");
  expect(result.data).toBeUndefined();
});

it("binds files and reviews to one origin and connection lifetime, even with duplicate URIs", async () => {
  const { service, source, turn, enable } = await fixture();
  const first = await enable();
  const second = await enable("Support");
  const tools = turn();
  expect((await tools.executeTool(load, first)).success).toBe(true);
  expect(
    (await tools.executeTool(read, { ...second, reference })).success,
  ).toBe(false);
  const cross = approval(await tools.executeTool(load, second));
  expect(cross.request.message).toContain("Support");
  expect(cross.request.message).toContain("Orders");
  expect(source.reads).toEqual([uri]);
  await service.setEnabled(second.connectionId, false);
  await service.setEnabled(second.connectionId, true);
  expect(
    (await turn().executeTool(load, second, { exchanges: [cross] })).success,
  ).toBe(false);
  await service.setEnabled(first.connectionId, false);
  expect((await tools.executeTool(read, { ...first, reference })).success).toBe(
    false,
  );
  await service.setEnabled(first.connectionId, true);
  expect((await tools.executeTool(read, { ...first, reference })).success).toBe(
    false,
  );
  expect(source.reads).toEqual([uri]);
});

it("ends access to a skill's files when a new user turn begins", async () => {
  const { turn, enable, source } = await fixture();
  const tools = turn();
  const args = await enable();
  expect((await tools.executeTool(load, args)).success).toBe(true);
  tools.beginTurn();
  expect((await tools.executeTool(read, { ...args, reference })).success).toBe(
    false,
  );
  expect(source.reads).toEqual([uri]);
});

it("uses multiple top-level skills from one server without prompting or losing earlier references", async () => {
  const { turn, enable, source } = await fixture();
  const args = await enable();
  const tools = turn();
  const other = baseUri + "support/refunds/SKILL.md";
  source.files.set(other, markdown);
  expect((await tools.executeTool(load, args)).success).toBe(true);
  expect((await tools.executeTool(load, { ...args, uri: other })).success).toBe(
    true,
  );
  expect((await tools.executeTool(read, { ...args, reference })).success).toBe(
    true,
  );
  expect(source.reads).toEqual([uri, other, guide]);
});

it("keeps a nested SKILL.md as supporting text until it receives its own consent", async () => {
  const { storage, source, files, turn, run, enable } = await fixture();
  const nested = "exchange/SKILL.md";
  const nestedMarkdown =
    "---\nname: exchange\ndescription: Exchange a purchase\n---\nCheck the receipt.";
  const child = await skillEntry(
    "billing/refunds/exchange",
    { "SKILL.md": nestedMarkdown },
    { baseUri },
  );
  source.entries = [
    await skillEntry(
      "billing/refunds",
      { ...files, [nested]: nestedMarkdown },
      { baseUri },
    ),
    child,
  ];
  source.files.set(child.uri, nestedMarkdown);
  const args = await enable();
  const tools = turn();
  expect((await tools.executeTool(load, args)).success).toBe(true);
  const support = await tools.executeTool(read, { ...args, reference: nested });
  expect(support.data).toMatchObject({
    uri,
    reference: child.uri,
    text: nestedMarkdown,
  });
  await run({
    respond: async () => ({
      output: [
        {
          type: "function_call",
          call_id: crypto.randomUUID(),
          name: load,
          arguments: JSON.stringify({ ...args, uri: child.uri }),
        },
      ],
    }),
  });
  const pending = storage.snapshot().conversation.find(isToolExecution);
  if (pending?.outcome.status !== "input-required")
    throw new Error("Missing nested skill question");
  expect(pending.outcome.request.message).toContain("exchange");
  expect(source.reads).toEqual([uri, child.uri]);
  let answered: ToolExecution | undefined;
  await storage.update((draft) => {
    answered = answerQuestion(
      draft.conversation,
      { executionId: pending.id, index: 0 },
      { action: "approve", remember: false },
      Date.now(),
    );
  });
  let received = "";
  await run(
    {
      respond: async ({ input }) => {
        received = JSON.stringify(input);
        return {
          output: [{ type: "message", role: "assistant", content: "Done" }],
        };
      },
    },
    answered,
  );
  expect(received).toContain("Check the receipt.");
  expect(JSON.stringify(storage.snapshot())).not.toContain(
    "Check the receipt.",
  );
});

it("rejects changed bytes and uses the refreshed entry only on a new load", async () => {
  const { source, files, turn, enable } = await fixture();
  const args = await enable();
  const tools = turn();
  expect((await tools.executeTool(load, args)).success).toBe(true);
  const changed = "Return within 45 days.";
  source.files.set(guide, changed);
  source.entries = [
    await skillEntry(
      "billing/refunds",
      { ...files, [reference]: changed },
      { baseUri },
    ),
  ];
  const result = await tools.executeTool(read, { ...args, reference });
  expect(result.error).toContain("could not verify");
  expect(JSON.stringify(result)).not.toContain(changed);
  expect(source.gets).toEqual([uri]);
  expect((await tools.executeTool(read, { ...args, reference })).success).toBe(
    false,
  );
  expect((await tools.executeTool(load, args)).success).toBe(false);
  expect(source.reads).toEqual([uri, guide]);
  tools.beginTurn();
  expect((await tools.executeTool(load, args)).success).toBe(true);
  expect(
    (await tools.executeTool(read, { ...args, reference })).data,
  ).toMatchObject({ text: changed });
});

it("does not read an unlisted file or fetch a URL supplied as a reference", async () => {
  const { source, turn, enable } = await fixture();
  const args = await enable();
  const tools = turn();
  expect((await tools.executeTool(load, args)).success).toBe(true);
  expect(
    (
      await tools.executeTool(read, {
        ...args,
        reference: "https://elsewhere.test/file",
      })
    ).success,
  ).toBe(false);
  expect(source.reads).toEqual([uri]);
  expect(source.gets).toEqual([uri]);
  // A bad path must not make other files under the unchanged manifest unreadable.
  expect(
    (await tools.executeTool(read, { ...args, reference })).data,
  ).toMatchObject({ text: "Return within 30 days." });
  expect(source.reads).toEqual([uri, guide]);
});

it("keeps later connections and skills discoverable when the catalog exceeds the turn budget", async () => {
  const { source, turn, enable } = await fixture();
  source.entries = Array.from({ length: 300 }, (_, i) => ({
    uri: `repo://team/department-${i}/SKILL.md`,
    frontmatter: { name: `department-${i}`, description: "x".repeat(950) },
    resources: "dynamic",
  }));
  await enable();
  const second = await enable("Support");
  const tools = turn();
  const catalog = tools.beginTurn();
  expect(catalog.length).toBeLessThan(9000);
  expect(catalog).toContain(second.connectionId);
  const budget = new TurnResultBudget();
  const listing = await tools.executeTool("lumen_list_connections", {});
  if (listing.status) throw new Error("Unexpected prompt");
  const connections = budget.fit(listing).data;
  expect(connections).toMatchObject([{ name: "Orders" }, { name: "Support" }]);
  const search = await tools.executeTool("lumen_list_connections", {
    skillQuery: "department-299",
  });
  expect(search.data).toMatchObject([
    { skills: [{ name: "department-299" }] },
    { skills: [{ name: "department-299" }] },
  ]);
  expect(source.reads).toEqual([]);
});

it("lets the agent continue a long verified file without fetching it again", async () => {
  const { service, source, files, turn, enable } = await fixture();
  const longText = " " + "📖".repeat(130_000) + "Last page.";
  source.entries = [
    await skillEntry(
      "billing/refunds",
      { ...files, [reference]: longText },
      { baseUri },
    ),
  ];
  source.files.set(guide, longText);
  const args = await enable();
  const tools = turn();
  await tools.executeTool(load, args);
  const first = await tools.executeTool(read, { ...args, reference });
  if (first.status) throw new Error("Unexpected prompt");
  const page = z
    .object({ text: z.string(), nextOffset: z.number() })
    .parse(new TurnResultBudget().fit(first).data);
  expect(page.text).toBe(longText.slice(0, page.nextOffset));
  expect(page.text.endsWith("📖")).toBe(true);
  const next = await tools.executeTool(read, {
    ...args,
    reference: guide,
    offset: page.nextOffset,
  });
  expect(next.data).toMatchObject({ text: expect.stringMatching(/^📖/) });
  const last = await tools.executeTool(read, {
    ...args,
    reference,
    offset: longText.length - 10,
  });
  expect(last.data).toMatchObject({ text: "Last page.", verified: true });
  await service.setEnabled(args.connectionId, false);
  await service.setEnabled(args.connectionId, true);
  expect(
    (
      await tools.executeTool(read, {
        ...args,
        reference,
        offset: page.nextOffset,
      })
    ).success,
  ).toBe(false);
  expect(source.reads).toEqual([uri, guide]);
});

it("continues long instructions by skill URI without repeating the frontmatter", async () => {
  const { source, turn, enable } = await fixture();
  const root = markdown + "x".repeat(40_000);
  source.entries = [
    await skillEntry("billing/refunds", { "SKILL.md": root }, { baseUri }),
  ];
  source.files.set(uri, root);
  const args = await enable();
  const tools = turn();
  const loaded = await tools.executeTool(load, args);
  const first = z
    .object({ instructions: z.string(), nextOffset: z.number() })
    .parse(loaded.data);
  const next = await tools.executeTool(read, {
    ...args,
    reference: uri,
    offset: first.nextOffset,
  });
  const last = z.object({ text: z.string() }).parse(next.data);
  expect(first.instructions + last.text).toBe(
    instructions + "x".repeat(40_000),
  );
  expect(source.reads).toEqual([uri]);
});

it("keeps a connection usable after listing fails and never forwards the provider error", async () => {
  const { service, source, turn, enable } = await fixture();
  source.fail = true;
  const args = await enable();
  expect(service.list()[0]).toMatchObject({
    status: "connected",
    skillCount: null,
  });
  const tools = turn();
  expect(tools.beginTurn()).not.toContain("private provider error");
  expect((await tools.executeTool(load, args)).success).toBe(true);
  expect(source.gets).toEqual([uri]);
});
