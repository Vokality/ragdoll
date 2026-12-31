import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

// A real child process. Only the MCP SDK writes to stdout.
serveStdio(
  ({ era }) => {
    const server = new McpServer({ name: "Local fixture", version: "1" });
    server.registerTool(
      "echo",
      { inputSchema: z.object({ text: z.string() }) },
      ({ text }) => ({
        content: [{ type: "text", text }],
        structuredContent: {
          era,
          argument: process.argv[2],
          directory: process.cwd(),
          authenticated: process.env.FIXTURE_SECRET === "private-value",
          pid: process.pid,
        },
      }),
    );
    return server;
  },
  { legacy: "reject" },
);
