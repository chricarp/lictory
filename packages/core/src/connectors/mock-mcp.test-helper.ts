import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

// A remote MCP server for connector tests, on loopback (set
// CONNECTORS_ALLOW_PRIVATE_NETWORKS to reach it).

export type MockTool = {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  // What a call returns.
  result?: (args: Record<string, unknown>) => string;
};

// A tiny Streamable HTTP MCP server: initialize (with a session id),
// notifications, tools/list (paged two at a time) and tools/call, answered
// as JSON or as an event stream. It checks the bearer token.
export async function mockServer(
  options: { token?: string; sse?: boolean } = {},
) {
  const state = {
    tools: [] as MockTool[],
    calls: [] as { name: string; args: Record<string, unknown> }[],
    sessions: new Set<string>(),
    headers: [] as IncomingMessage["headers"][],
  };
  const answer = (res: ServerResponse, body: unknown, session?: string) => {
    const headers: Record<string, string> = session
      ? { "mcp-session-id": session }
      : {};
    if (options.sse) {
      res.writeHead(200, { ...headers, "content-type": "text/event-stream" });
      res.end(`event: message\ndata: ${JSON.stringify(body)}\n\n`);
    } else {
      res.writeHead(200, { ...headers, "content-type": "application/json" });
      res.end(JSON.stringify(body));
    }
  };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString("utf8")));
    req.on("end", () => {
      state.headers.push(req.headers);
      if (
        options.token &&
        req.headers.authorization !== `Bearer ${options.token}`
      ) {
        res.writeHead(401).end();
        return;
      }
      if (req.method === "DELETE") {
        state.sessions.delete(String(req.headers["mcp-session-id"]));
        res.writeHead(200).end();
        return;
      }
      const message = JSON.parse(raw) as {
        id?: number;
        method: string;
        params?: Record<string, unknown>;
      };
      if (message.method === "initialize") {
        const session = crypto.randomUUID();
        state.sessions.add(session);
        answer(
          res,
          {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "Mock analytics", version: "1.2.3" },
            },
          },
          session,
        );
        return;
      }
      if (!state.sessions.has(String(req.headers["mcp-session-id"]))) {
        res.writeHead(404).end();
        return;
      }
      if (message.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      if (message.method === "tools/list") {
        const start = Number(message.params?.cursor ?? 0);
        const page = state.tools.slice(start, start + 2);
        answer(res, {
          jsonrpc: "2.0",
          id: message.id,
          result: {
            tools: page.map((t) => ({
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema ?? {
                type: "object",
                properties: { query: { type: "string" } },
              },
              ...(t.annotations && { annotations: t.annotations }),
            })),
            ...(start + 2 < state.tools.length && {
              nextCursor: String(start + 2),
            }),
          },
        });
        return;
      }
      if (message.method === "tools/call") {
        const name = String(message.params?.name);
        const args = (message.params?.arguments ?? {}) as Record<
          string,
          unknown
        >;
        state.calls.push({ name, args });
        const tool = state.tools.find((t) => t.name === name);
        answer(res, {
          jsonrpc: "2.0",
          id: message.id,
          result: tool
            ? {
                content: [{ type: "text", text: tool.result?.(args) ?? "ok" }],
              }
            : {
                content: [{ type: "text", text: "no such tool" }],
                isError: true,
              },
        });
        return;
      }
      answer(res, {
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: "Method not found" },
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
