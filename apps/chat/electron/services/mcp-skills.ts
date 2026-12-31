import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  SkillsClient,
  SkillVerificationError,
  type Skill,
  type SkillFile,
} from "@modelcontextprotocol/client/ext/skills";
import {
  ProtocolError,
  ProtocolErrorCode,
  type Client,
} from "@modelcontextprotocol/client";

export class SkillError extends Error {}

type PrepareRead = (signal?: AbortSignal) => Promise<{
  signal: AbortSignal;
  timeout: number;
}>;

/** Metadata stays with the authenticated SDK client. Files are read only on demand. */
export class McpSkills {
  readonly sessionId = randomUUID();
  private readonly entries = new Map<string, Skill>();
  private readonly client: SkillsClient;
  private readonly prepare: PrepareRead;
  private readonly listed = new Set<string>();
  private listingFailed = false;

  private constructor(client: SkillsClient, prepare: PrepareRead) {
    this.client = client;
    this.prepare = prepare;
  }

  static async discover(client: Client, prepare: PrepareRead) {
    const sdk = new SkillsClient(client, { skipInvalid: true });
    if (!client.getServerCapabilities()?.resources || !sdk.supported) return;
    const catalog = new McpSkills(sdk, prepare);
    const options = await prepare();
    try {
      const { skills, invalid } = await sdk.list({}, options);
      catalog.listingFailed = !skills.length && invalid.length > 0;
      for (const skill of skills) {
        catalog.listed.add(skill.uri);
        catalog.entries.set(skill.uri, skill);
      }
    } catch {
      options.signal.throwIfAborted();
      // Other tools and direct skills/get lookups can still work.
      catalog.listingFailed = true;
    }
    return catalog;
  }

  get count(): number | null {
    return this.listingFailed ? null : this.listed.size;
  }

  *summaries() {
    for (const uri of this.listed) {
      const entry = this.entries.get(uri);
      if (!entry) continue;
      const { name, description } = entry.frontmatter;
      yield { uri, name, description };
    }
  }

  /** A path prefix alone isn't a parent. It must be a skill on this server. */
  parentOf(skill: Skill): Skill | undefined {
    const target = new URL(skill.uri).href;
    for (const parent of this.entries.values()) {
      if (parent !== skill && target.startsWith(new URL(".", parent.uri).href))
        return parent;
    }
    return undefined;
  }

  async lookup(uri: string, signal?: AbortSignal): Promise<Skill> {
    const known = this.entries.get(uri);
    if (known) return known;
    const options = await this.prepare(signal);
    const { skill } = await this.client.get(uri, options);
    options.signal.throwIfAborted();
    const existing = this.entries.get(skill.uri);
    if (existing) return existing;
    this.entries.set(skill.uri, skill);
    return skill;
  }

  checkCurrent(skill: Skill) {
    if (this.entries.get(skill.uri) !== skill)
      throw new SkillError(
        "The skill changed while in use. Load its new version in a fresh turn.",
      );
  }

  async read(
    skill: Skill,
    ref?: string,
    signal?: AbortSignal,
  ): Promise<SkillFile> {
    this.checkCurrent(skill);
    const options = await this.prepare(signal);
    try {
      const file = await this.client.read(skill, ref, options);
      options.signal.throwIfAborted();
      return file;
    } catch (error) {
      const missing =
        error instanceof ProtocolError &&
        error.code === ProtocolErrorCode.InvalidParams;
      if (!(error instanceof SkillVerificationError) && !missing) throw error;
      // A bad path can also fail verification. Keep held entries valid
      // unless the server actually changed the skill.
      const fresh = await this.client
        .get(skill.uri, options)
        .catch(() => undefined);
      options.signal.throwIfAborted();
      if (
        fresh &&
        this.entries.get(skill.uri) === skill &&
        (!isDeepStrictEqual(fresh.skill.frontmatter, skill.frontmatter) ||
          !isDeepStrictEqual(fresh.skill.resources, skill.resources))
      )
        this.entries.set(skill.uri, fresh.skill);
      throw new SkillError(
        "Lumen could not verify this file. No content was used. Load the skill again for the latest version.",
      );
    }
  }
}
