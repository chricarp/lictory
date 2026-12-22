import type { HarnessContext } from "@lictory/runner/harness/types";

// A one-line description of a tool call for the transcript.
export function summarize(tool: string, input: Record<string, unknown>) {
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = input[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  };
  const detail =
    pick("command", "cmd") ??
    pick("file_path", "path", "notebook_path") ??
    pick("pattern", "query", "url", "description", "prompt");
  const line = detail?.split("\n")[0]?.slice(0, 200);
  return line ? `${tool}: ${line}` : tool;
}

type McpResult = {
  result?: { isError?: boolean; content?: { text?: string }[] };
  error?: { message: string };
};

// Calls one of Lictory's MCP tools with the session's token, as a harness's
// MCP client does; the tool's error is thrown. The output is JSON text in
// the result's content, as clients read it.
export async function callLictoryTool(
  ctx: HarnessContext,
  name: string,
  args: unknown,
  signal: AbortSignal = ctx.signal,
) {
  const response = await fetch(ctx.lictory.mcpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ctx.lictory.token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
    signal,
  });
  if (!response.ok && !response.headers.get("content-type")?.includes("json"))
    throw new Error(
      `Lictory answered ${name} with HTTP ${response.status}. Try again; if it persists, check the server's logs.`,
    );
  const body = (await response.json()) as McpResult;
  if (body.error) throw new Error(body.error.message);
  if (body.result?.isError)
    throw new Error(body.result.content?.[0]?.text ?? `${name} failed`);
  const text = body.result?.content?.[0]?.text;
  return text === undefined ? undefined : (JSON.parse(text) as unknown);
}
