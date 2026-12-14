import { Router } from "express";

import { getBavaCore } from "../core/runtime";
import {
  BavaMcpServer,
  MCP_PROTOCOL_VERSION,
  type JsonRpcRequest,
} from "./mcpServer";

const mcpRouter = Router();

function getServer(): BavaMcpServer {
  return new BavaMcpServer(getBavaCore());
}

/**
 * Streamable HTTP MCP endpoint (JSON-RPC 2.0)
 * Accepts single or batched JSON-RPC messages from MCP clients.
 */
mcpRouter.post("/", async (req, res) => {
  const server = getServer();
  const body = req.body as unknown;

  if (Array.isArray(body)) {
    const responses = [];
    for (const item of body) {
      if (item && typeof item === "object" && (item as JsonRpcRequest).jsonrpc === "2.0") {
        const reply = await server.handleJsonRpc(item as JsonRpcRequest);
        if (reply !== null) {
          responses.push(reply);
        }
      }
    }
    if (responses.length === 0) {
      res.status(202).end();
      return;
    }
    res.json(responses);
    return;
  }

  if (
    !body ||
    typeof body !== "object" ||
    (body as JsonRpcRequest).jsonrpc !== "2.0" ||
    typeof (body as JsonRpcRequest).method !== "string"
  ) {
    res.status(400).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32600,
        message: "Invalid JSON-RPC 2.0 request.",
      },
    });
    return;
  }

  const reply = await server.handleJsonRpc(body as JsonRpcRequest);
  if (reply === null) {
    res.status(202).end();
    return;
  }

  res.json(reply);
});

/**
 * GET /mcp:
 * - If client accepts text/event-stream, opens an SSE keepalive stream.
 * - Otherwise returns human-readable MCP server metadata & tool list.
 */
mcpRouter.get("/", (req, res) => {
  const accept = req.header("accept") ?? "";
  const server = getServer();

  if (accept.includes("text/event-stream")) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    res.write(
      `event: endpoint\ndata: ${JSON.stringify({
        endpoint: "/mcp",
        protocolVersion: MCP_PROTOCOL_VERSION,
      })}\n\n`,
    );

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": keepalive\n\n");
      }
    }, 25_000);

    req.on("close", () => {
      clearInterval(keepAlive);
    });
    return;
  }

  res.json({
    service: "BavaAtlas MCP Server",
    protocolVersion: MCP_PROTOCOL_VERSION,
    transport: "streamable-http",
    endpoint: "/mcp",
    tools: server.listTools().map((t) => ({
      name: t.name,
      description: t.description,
    })),
  });
});

export default mcpRouter;
