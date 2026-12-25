import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
// The lead reads the same targets a person-configured crew gets in its briefing.
export async function act({ step, prompt, say, server, usage }) {
  usage.input_tokens = 13;
  usage.output_tokens = 7;
  if (step.crew === "child") return say("I joined the crew.");
  if (step.recover) {
    const paths = execFileSync("git", ["worktree", "list", "--porcelain"], {
      encoding: "utf8",
    })
      .split("\n")
      .filter((line) => line.startsWith("worktree "))
      .map((line) => line.slice(9));
    if (paths.some((path) => existsSync(path + "/solution.txt")))
      return say("I found the earlier candidate.");
  }
  const headers = {
    ...server.headers,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  let id = 0;
  const post = async (method, params) =>
    fetch(server.url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        ...(!method.startsWith("notifications/") && { id: ++id }),
        method,
        params,
      }),
    });
  const first = await post("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "scripted", version: "1.0.0" },
  });
  headers["MCP-Session-Id"] = first.headers.get("mcp-session-id");
  if (!headers["MCP-Session-Id"]) throw new Error(await first.text());
  await post("notifications/initialized", {});
  const use = async (name, args) =>
    (await post("tools/call", { name, arguments: args })).text();
  await use("orchestrator_capabilities", {});
  for (const [index, match] of [
    ...prompt.matchAll(/target: (\{.*\})$/gm),
  ].entries()) {
    const target = JSON.parse(match[1]);
    const task =
      "Work on " +
      target.model +
      ".\n\n```steps\n" +
      JSON.stringify(step.crew[index]) +
      "\n```";
    const result = await use("delegate_task", {
      task,
      title: "Build with " + target.model,
      target,
      isolation:
        step.isolateAll || (index === 0 && !step.review)
          ? "worktree"
          : "shared",
      mode: "async",
    });
    say("Delegated to " + target.model + " " + result.slice(0, 600));
  }
}
