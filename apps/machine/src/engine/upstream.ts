import type { Way } from "@lictory/machine-protocol/events";
import { readFileSync } from "node:fs";

// The engine speaks to its agents as an app on a person's desk. What is not true in a job is changed
// here, in memory, when the engine loads: its files stay as upstream built them. Every change must
// find its place exactly once, or the engine does not start and says which one failed.
// `seams.json` lists these places; `upstream.test.ts` checks them against the built engine.

export type Change = {
  name: string;
  /** The beginning of the bundle's file name. */
  file: string;
  /** The source of a regular expression. */
  find: string;
  /** As for `String.replace`. */
  put: string;
};

/** The tools of the engine that do in a job what they say. The agent does not see the others. */
export const tools = [
  "orchestrator_capabilities",
  "delegate_task",
  "task_status",
  "task_cancel",
  "t3_thread_wait",
  "t3_thread_send",
  "t3_thread_read",
  "t3_thread_list",
  "t3_thread_interrupt",
  "t3_background_wait",
  "tool_search",
  "tool_call",
];

const briefing = `## Lictory

You work in one sandbox on one task. People can message you, answer questions and stop your turn.
- Lictory publishes only the lead's branch and opens one pull request. Never push, open a pull request, change a submodule or ask for credentials.
- If you are a crew member, read your instructions first. Do the part the lead gave you. Start no other agents. Report what you changed, your commit and which checks passed.
- A coding tool's native subagents use its own model. Only delegate_task reaches the named crew.
- After delegating, do useful work or end your turn. Completion wakes you. Do not poll task_status. Wait for commands whose results matter with t3_background_wait.`;

const ways: Record<Way, string> = {
  solo: "Work alone. Do not delegate or start subagents.",
  crew: "Split the task into concrete parts. Hand each member a part with a clear result. Check their work and put the pieces together.",
  compare:
    "Try at least two independent solutions, counting your own. Give each member the entire task in its own worktree. Run the project's checks on each result. Keep or combine the best. End with 'Selected <branch> because <reason>' and explain the tradeoffs.",
  review:
    "Build the change yourself. Ask crew members who did not build it to review the diff. Fix real findings and ask again, for at most three rounds. List unresolved findings in the summary.",
};
export function leadBriefing(
  way: Way,
  lead: string,
  roster: string[],
  missing: string[] = [],
) {
  return [
    `You are ${lead}, the lead. ${ways[way]}`,
    ...(way === "solo"
      ? []
      : [
          roster.length
            ? "Call orchestrator_capabilities once. Use delegate_task with the exact target below. Start each task by telling the member to read its file first. The child sees only that task."
            : "No crew member is available. Say who is missing and why. Never silently work alone.",
          ...roster,
          ...missing,
          "If delegation fails, say who could not work and why. Never silently work alone. For comparison or review, ask for help if nobody can join.",
          'Commit before delegating isolated work. Worktrees start at HEAD. When more than one agent edits, give each editor isolation:"worktree". Keep at most eight crew members at work.',
          "Merge the commits you keep into the session branch in the lead's original folder. Leave every worktree in place so Lictory can save each candidate. Run the project's checks again there after merging. Only those checks count.",
        ]),
  ].join("\n");
}

export const changes: Change[] = [
  {
    name: "what the engine tells its agents",
    file: "orchestrationInstructions-",
    find: "const t3CodeOrchestrationSections=\\(",
    put: `const t3CodeOrchestrationSections=()=>[${JSON.stringify(briefing).replaceAll("$", "$$$$")}],upstreamSections=(`,
  },
  {
    name: "linking pull requests",
    file: "orchestrationInstructions-",
    find: "<pull_request_linking>[\\s\\S]*?</pull_request_linking>",
    put: "",
  },
  {
    name: "how to show files to a person",
    file: "orchestrationInstructions-",
    find: " You can embed images, video[^<]*(?=</runtime_info>)",
    put: "",
  },
  {
    name: "the list of tools to search for",
    file: "orchestrationInstructions-",
    find: ", or optional tools like `preview_\\*`[^)]*\\)",
    put: ")",
  },
  {
    name: "the tools themselves",
    file: "server-",
    find: "addTool:(\\w+)\\(function\\*\\((\\w+)\\)\\{",
    put: `addTool:$1(function*($2){if(!${JSON.stringify(tools)}.includes($2.tool.name))return;`,
  },
  {
    // Upstream cuts it at 400 characters. A person decides about all of it.
    name: "what Claude Code asks permission for",
    file: "ClaudeAdapter-",
    find: "function summarizeClaudeToolRequest\\((\\w+),(\\w+)\\)\\{",
    put: "function summarizeClaudeToolRequest($1,$2){{let{command:c,description:d,...more}=claudeNativeToolInputValue($2)??{};return typeof c==`string`?`${$1}: ${c}${Object.keys(more).length?`\\n${JSON.stringify(more)}`:``}`:`${$1}: ${JSON.stringify(claudeNativeToolInputValue($2))}`}",
  },
];

/** Applies the changes of one file. Exported for the test and run in the sandbox: it stands alone. */
export function changed(text: string, wanted: Change[]): string {
  for (const { name, find, put } of wanted) {
    const found = text.match(new RegExp(find, "g"))?.length ?? 0;
    if (found !== 1)
      throw new Error(
        `This version of the engine does not fit this version of Lictory: "${name}" is there ${found} times instead of once.`,
      );
    text = text.replace(new RegExp(find), put);
  }
  return text;
}

/** A module for `node --import`, in front of the engine at `bin`. */
export const preload =
  () => `import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const changes = ${JSON.stringify(changes)};
const changed = ${changed.toString()};
const folder = dirname(realpathSync(process.argv[1]));
const texts = new Map();
for (const file of new Set(changes.map((c) => c.file))) {
  const names = readdirSync(folder).filter((n) => n.startsWith(file) && n.endsWith(".mjs"));
  const fits = names.filter((n) => {
    const text = readFileSync(join(folder, n), "utf8");
    return changes.some((c) => c.file === file && new RegExp(c.find).test(text));
  });
  if (fits.length !== 1) throw new Error("This version of the engine does not fit this version of Lictory: " + file + "*.mjs");
  const path = join(folder, fits[0]);
  texts.set(path, changed(readFileSync(path, "utf8"), changes.filter((c) => c.file === file)));
}
registerHooks({
  load(url, context, next) {
    const source = url.startsWith("file:") ? texts.get(fileURLToPath(url)) : undefined;
    return source === undefined ? next(url, context) : { format: "module", source, shortCircuit: true };
  },
});
`;

/** For tests and the seams check: applies all changes to the engine in `folder`. */
export function fitsEngine(folder: string, names: string[]): void {
  for (const file of new Set(changes.map((c) => c.file))) {
    const wanted = changes.filter((c) => c.file === file);
    const texts = names
      .filter((n) => n.startsWith(file) && n.endsWith(".mjs"))
      .map((n) => readFileSync(`${folder}/${n}`, "utf8"))
      .filter((text) => wanted.some((c) => new RegExp(c.find).test(text)));
    if (texts.length !== 1)
      throw new Error(`No single file ${file}*.mjs holds the changed places.`);
    changed(texts[0]!, wanted);
  }
}
