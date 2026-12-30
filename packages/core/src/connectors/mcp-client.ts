import {
  EgressError,
  egressRequest,
  type EgressPolicy,
  type Resolver,
} from "@lictory/core/lib/egress";
import { tr } from "@lictory/core/i18n/text";

// A small MCP client for connectors (docs/internals/agents-at-work.md#connectors):
// the Streamable HTTP transport (JSON-RPC over POST, answered as JSON or as
// an event stream), enough for initialize, tools/list and tools/call. Every
// request goes through the egress guard (lib/egress.ts): addresses judged,
// no redirects, bounded time and size. It never follows a server-initiated
// stream (GET) and answers no server requests: a connector only calls tools.

export const PROTOCOL_VERSION = "2025-06-18";

export type ConnectorFailure =
  // The server refused the credential, or asks for one.
  | "unauthorized"
  // The egress guard refused the destination (private network, metadata).
  | "blocked"
  // Not reachable: DNS, connection, TLS, timeout.
  | "unreachable"
  // Answered, but not as an MCP server would.
  | "protocol"
  // The answer was larger than allowed.
  | "too_large"
  // A JSON-RPC error from the server.
  | "server";

export class ConnectorError extends Error {
  constructor(
    readonly failure: ConnectorFailure,
    message: string,
  ) {
    super(message);
    this.name = "ConnectorError";
  }
}

export type McpTool = {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
};

export type McpToolResult = {
  // Text of every content block, in order (images and other binary blocks
  // are named, not carried).
  text: string;
  isError: boolean;
};

export type McpServerInfo = {
  name: string | null;
  version: string | null;
  protocolVersion: string;
};

export type McpEndpoint = {
  url: string;
  // The authentication header, when the connector has one.
  auth?: { header: string; value: string } | null;
  policy: EgressPolicy & { resolve?: Resolver };
  timeoutMs: number;
  maxResponseBytes: number;
  clientVersion?: string;
};

type JsonRpcResponse = {
  jsonrpc: "2.0";
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string };
};

const MAX_PAGES = 20;
const MAX_TOOLS = 500;

const clip = (text: string, max = 300) =>
  text.length > max ? `${text.slice(0, max)}…` : text;

// The JSON-RPC responses in an answer: a JSON body (one message or a
// batch), or the `data:` lines of an event stream.
function messagesOf(contentType: string, body: string): unknown[] {
  if (contentType.includes("text/event-stream")) {
    const messages: unknown[] = [];
    for (const block of body.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (!data.trim()) continue;
      try {
        messages.push(JSON.parse(data));
      } catch {
        // A keep-alive or a non-JSON event: not a response.
      }
    }
    return messages;
  }
  try {
    const parsed = JSON.parse(body) as unknown;
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    throw new ConnectorError(
      "protocol",
      tr(
        "The server's answer is not MCP (expected JSON or an event stream). Check the URL: it should be the server's MCP endpoint.",
      ),
    );
  }
}

// One MCP session with a server. Initializes lazily, reuses the server's
// session id, and initializes again once when the server forgets it.
export class McpConnection {
  private sessionId: string | null = null;
  private protocolVersion: string | null = null;
  private info: McpServerInfo | null = null;
  private nextId = 1;

  constructor(private readonly endpoint: McpEndpoint) {}

  private async post(
    message: Record<string, unknown>,
  ): Promise<{ status: number; messages: unknown[] }> {
    const { endpoint } = this;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(this.protocolVersion && {
        "mcp-protocol-version": this.protocolVersion,
      }),
      ...(this.sessionId && { "mcp-session-id": this.sessionId }),
      ...(endpoint.auth && { [endpoint.auth.header]: endpoint.auth.value }),
    };
    let response;
    try {
      response = await egressRequest(
        endpoint.url,
        {
          method: "POST",
          headers,
          body: JSON.stringify(message),
          timeoutMs: endpoint.timeoutMs,
          maxResponseBytes: endpoint.maxResponseBytes,
        },
        endpoint.policy,
      );
    } catch (error) {
      if (error instanceof EgressError)
        throw new ConnectorError(
          error.reason === "blocked_address" || error.reason === "invalid_url"
            ? "blocked"
            : "unreachable",
          error.message,
        );
      throw error;
    }
    const { status } = response;
    if (status === 401 || status === 403)
      throw new ConnectorError(
        "unauthorized",
        endpoint.auth
          ? tr(
              "The server refused the token (HTTP {status}). Check the token and its header.",
              { status },
            )
          : tr(
              "The server asks for authentication (HTTP {status}). Add its token to the connector.",
              { status },
            ),
      );
    if (status >= 300 && status < 400)
      throw new ConnectorError(
        "protocol",
        response.headers.location
          ? tr(
              "The server redirected (HTTP {status} to {location}). Lictory does not follow redirects: enter the final URL.",
              { status, location: clip(response.headers.location, 200) },
            )
          : tr(
              "The server redirected (HTTP {status}). Lictory does not follow redirects: enter the final URL.",
              { status },
            ),
      );
    if (status === 202 || status === 204) return { status, messages: [] };
    if (status === 404 && this.sessionId) return { status, messages: [] };
    if (status < 200 || status >= 300)
      throw new ConnectorError(
        status >= 500 ? "unreachable" : "protocol",
        status === 404
          ? tr(
              "The server answered HTTP {status}: no MCP endpoint at this URL.",
              { status },
            )
          : tr("The server answered HTTP {status}.", { status }),
      );
    if (response.truncated)
      throw new ConnectorError(
        "too_large",
        tr("The server's answer is larger than {size} KB.", {
          size: Math.round(endpoint.maxResponseBytes / 1024),
        }),
      );
    const session = response.headers["mcp-session-id"];
    if (session && !this.sessionId) this.sessionId = session.slice(0, 500);
    return {
      status,
      messages: messagesOf(
        response.headers["content-type"] ?? "",
        response.body,
      ),
    };
  }

  private async request(
    method: string,
    params: Record<string, unknown>,
    retried = false,
  ): Promise<unknown> {
    if (method !== "initialize" && !this.info) await this.initialize();
    const id = this.nextId++;
    const { status, messages } = await this.post({
      jsonrpc: "2.0",
      id,
      method,
      params,
    });
    // The server ended the session: start a new one, once.
    if (status === 404) {
      if (retried || method === "initialize")
        throw new ConnectorError(
          "protocol",
          tr("The server ended the session."),
        );
      this.sessionId = null;
      this.info = null;
      this.protocolVersion = null;
      return this.request(method, params, true);
    }
    const answer = messages.find(
      (m): m is JsonRpcResponse =>
        typeof m === "object" && m !== null && (m as JsonRpcResponse).id === id,
    );
    if (!answer)
      throw new ConnectorError(
        "protocol",
        tr("The server did not answer {method}.", { method }),
      );
    if (answer.error)
      throw new ConnectorError(
        "server",
        answer.error.message == null
          ? tr("The server refused {method}: no reason given", { method })
          : tr("The server refused {method}: {message}", {
              method,
              message: clip(String(answer.error.message)),
            }),
      );
    return answer.result;
  }

  async initialize(): Promise<McpServerInfo> {
    if (this.info) return this.info;
    const result = (await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: {
        name: "Lictory",
        version: this.endpoint.clientVersion ?? "0",
      },
    })) as {
      protocolVersion?: unknown;
      serverInfo?: { name?: unknown; version?: unknown };
      capabilities?: { tools?: unknown };
    } | null;
    if (!result || typeof result !== "object")
      throw new ConnectorError(
        "protocol",
        tr("The server's answer to initialize is not MCP."),
      );
    const version =
      typeof result.protocolVersion === "string"
        ? result.protocolVersion.slice(0, 40)
        : PROTOCOL_VERSION;
    this.protocolVersion = version;
    const info: McpServerInfo = {
      name:
        typeof result.serverInfo?.name === "string"
          ? clip(result.serverInfo.name, 120)
          : null,
      version:
        typeof result.serverInfo?.version === "string"
          ? clip(result.serverInfo.version, 60)
          : null,
      protocolVersion: version,
    };
    this.info = info;
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    return info;
  }

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = (await this.request(
        "tools/list",
        cursor ? { cursor } : {},
      )) as { tools?: unknown; nextCursor?: unknown } | null;
      if (!result || !Array.isArray(result.tools))
        throw new ConnectorError(
          "protocol",
          tr("The server's tool list is not MCP."),
        );
      for (const raw of result.tools as Record<string, unknown>[]) {
        if (typeof raw?.name !== "string" || !raw.name) continue;
        tools.push({
          name: raw.name.slice(0, 128),
          ...(typeof raw.title === "string" && {
            title: clip(raw.title, 200),
          }),
          description:
            typeof raw.description === "string"
              ? raw.description.slice(0, 4000)
              : "",
          inputSchema:
            raw.inputSchema && typeof raw.inputSchema === "object"
              ? (raw.inputSchema as Record<string, unknown>)
              : { type: "object" },
          ...(typeof raw.annotations === "object" && raw.annotations
            ? { annotations: raw.annotations as Record<string, unknown> }
            : {}),
        });
        if (tools.length >= MAX_TOOLS) return tools;
      }
      if (typeof result.nextCursor !== "string" || !result.nextCursor) break;
      cursor = result.nextCursor;
    }
    return tools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<McpToolResult> {
    const result = (await this.request("tools/call", {
      name,
      arguments: args,
    })) as {
      content?: unknown;
      structuredContent?: unknown;
      isError?: unknown;
    } | null;
    if (!result || typeof result !== "object")
      throw new ConnectorError(
        "protocol",
        tr("The server's tool result is not MCP."),
      );
    const parts: string[] = [];
    if (Array.isArray(result.content))
      for (const block of result.content as Record<string, unknown>[]) {
        if (block?.type === "text" && typeof block.text === "string")
          parts.push(block.text);
        else if (
          block?.type === "resource" &&
          block.resource &&
          typeof (block.resource as { text?: unknown }).text === "string"
        )
          parts.push((block.resource as { text: string }).text);
        else if (typeof block?.type === "string")
          parts.push(`[${block.type} content omitted]`);
      }
    if (!parts.length && result.structuredContent !== undefined)
      parts.push(JSON.stringify(result.structuredContent));
    return { text: parts.join("\n\n"), isError: result.isError === true };
  }

  // Ends the server's session, best effort.
  async close() {
    if (!this.sessionId) return;
    const sessionId = this.sessionId;
    this.sessionId = null;
    this.info = null;
    try {
      await egressRequest(
        this.endpoint.url,
        {
          method: "DELETE",
          headers: {
            "mcp-session-id": sessionId,
            ...(this.protocolVersion && {
              "mcp-protocol-version": this.protocolVersion,
            }),
            ...(this.endpoint.auth && {
              [this.endpoint.auth.header]: this.endpoint.auth.value,
            }),
          },
          timeoutMs: 5_000,
          maxResponseBytes: 1024,
        },
        this.endpoint.policy,
      );
    } catch {
      // The session expires on the server anyway.
    }
  }
}
