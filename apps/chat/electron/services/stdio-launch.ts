import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
  stdioCommandSchema,
  type StdioCommand,
  type ConnectionRecord,
} from "../../shared/connections.js";
import type { ConnectionCredentialRepository } from "../infrastructure/connection-credential-repository.js";

export type ConfirmStdioLaunch = (
  launch: StdioCommand,
  environmentNames: string[],
  signal: AbortSignal,
) => Promise<boolean>;

export class StdioApprovalRequired extends Error {}

export function sameCommand(a: StdioCommand, b: StdioCommand): boolean {
  return (
    a.command === b.command &&
    a.cwd === b.cwd &&
    a.args.length === b.args.length &&
    a.args.every((arg, i) => arg === b.args[i])
  );
}

/** Only a user-approved launch can run in the background. The renderer cannot grant approval. */
export async function prepareStdio(
  connection: Extract<ConnectionRecord, { transport: "stdio" }>,
  credentials: ConnectionCredentialRepository,
  confirm: ConfirmStdioLaunch | undefined,
  signal: AbortSignal,
) {
  const launch = stdioCommandSchema.parse(connection);
  const { stdio } = await credentials.load(connection.id);
  signal.throwIfAborted();
  const stored = stdio && sameCommand(launch, stdio.launch) ? stdio : undefined;
  const env = stored?.env;
  if (!stored?.approved) {
    if (!confirm || !(await confirm(launch, Object.keys(env ?? {}), signal)))
      throw new StdioApprovalRequired();
    signal.throwIfAborted();
    await credentials.save(
      connection.id,
      { stdio: { launch, env, approved: true } },
      signal,
    );
  }
  return {
    create: () =>
      new StdioClientTransport({ ...launch, env, stderr: "ignore" }),
  };
}
