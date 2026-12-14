import readline from "node:readline";

import { getBavaCore } from "../core/runtime";
import { BavaMcpServer, type JsonRpcRequest } from "./mcpServer";

async function startStdioMcpServer(): Promise<void> {
  const core = getBavaCore();
  await core.initialize();

  const server = new BavaMcpServer(core);

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", async (rawLine) => {
    const line = rawLine.trim();
    if (!line) {
      return;
    }

    try {
      const parsed = JSON.parse(line) as JsonRpcRequest;
      const response = await server.handleJsonRpc(parsed);
      if (response !== null) {
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
    } catch (err) {
      const errorResponse = {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: err instanceof Error ? err.message : "Parse error",
        },
      };
      process.stdout.write(`${JSON.stringify(errorResponse)}\n`);
    }
  });

  rl.on("close", () => {
    process.exit(0);
  });

  process.stderr.write("BavaAtlas MCP STDIO server ready.\n");
}

startStdioMcpServer().catch((err) => {
  process.stderr.write(
    `Failed to start BavaAtlas MCP STDIO server: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
