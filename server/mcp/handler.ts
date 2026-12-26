import type { Request, Response } from "express";
import { store } from "../store.ts";
import { MCP_TOOL_DEFINITIONS, executeMcpTool } from "./tools.ts";

const MCP_PROTOCOL_VERSION = "2025-03-26";

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

/**
 * Streamable HTTP MCP endpoint at /mcp.
 * Supports JSON-RPC 2.0 POST requests (initialize, notifications/initialized,
 * tools/list, tools/call, ping) authenticated per user via Bearer token.
 * Compatible with Claude Desktop, Cursor, MCP Inspector, and automated eval clients.
 */
export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  // Handle CORS preflight safely for MCP Inspector (no wildcard on authenticated POST responses)
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader("Vary", "Origin");
  }

  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, Mcp-Session-Id");
    res.status(204).end();
    return;
  }

  if (req.method === "DELETE") {
    res.status(200).json({ ok: true });
    return;
  }

  // Authenticate bearer token on every MCP request
  const token = extractBearerToken(req);
  const user = token ? await store.run(() => store.getUserByToken(token)) : null;
  if (!user) {
    res.status(401).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32001,
        message: "Unauthorized: provide a valid Bearer token from POST /api/auth/login or POST /api/eval/token.",
      },
    });
    return;
  }

  if (req.method === "GET") {
    // Streamable HTTP SSE capability discovery (optional keepalive stream)
    const accept = req.headers.accept ?? "";
    if (accept.includes("text/event-stream")) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.write(`event: endpoint\ndata: /mcp\n\n`);
      const keepAlive = setInterval(() => {
        res.write(": ping\n\n");
      }, 15_000);
      res.on("close", () => clearInterval(keepAlive));
      return;
    }
    res.status(200).json({
      server: "twiggy-mcp-server",
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: "streamable-http",
      user: {
        id: user.id,
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.defaultBudget,
      },
      tools: MCP_TOOL_DEFINITIONS.map((t) => t.name),
    });
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const body = req.body as JsonRpcRequest | JsonRpcRequest[];
  const requests = Array.isArray(body) ? body : [body];
  const responses: Array<Record<string, unknown>> = [];

  for (const rpc of requests) {
    if (!rpc || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
      responses.push({
        jsonrpc: "2.0",
        id: rpc?.id ?? null,
        error: { code: -32600, message: "Invalid JSON-RPC 2.0 request." },
      });
      continue;
    }

    const id = rpc.id ?? null;

    switch (rpc.method) {
      case "initialize": {
        responses.push({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: "twiggy-mcp-server",
              version: "1.0.0",
            },
          },
        });
        break;
      }

      case "notifications/initialized":
      case "notifications/cancelled": {
        // Notifications expect no response body
        break;
      }

      case "ping": {
        responses.push({ jsonrpc: "2.0", id, result: {} });
        break;
      }

      case "tools/list": {
        responses.push({
          jsonrpc: "2.0",
          id,
          result: {
            tools: MCP_TOOL_DEFINITIONS,
          },
        });
        break;
      }

      case "tools/call": {
        const params = rpc.params ?? {};
        const toolName = typeof params.name === "string" ? params.name : "";
        const toolArgs = params.arguments ?? {};

        if (!toolName) {
          responses.push({
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "tools/call requires params.name." },
          });
          break;
        }

        const outcome = await store.run(() => executeMcpTool(toolName, toolArgs, user));
        responses.push({
          jsonrpc: "2.0",
          id,
          result: {
            isError: !outcome.ok,
            content: [
              {
                type: "text",
                text: JSON.stringify(outcome, null, 2),
              },
            ],
            structuredContent: outcome,
          },
        });
        break;
      }

      default: {
        responses.push({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${rpc.method}` },
        });
      }
    }
  }

  if (responses.length === 0) {
    res.status(202).end();
    return;
  }

  res.setHeader("Content-Type", "application/json");
  res.status(200).json(Array.isArray(body) ? responses : responses[0]);
}
