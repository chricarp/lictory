// Landing copy that is also published as structured data and in llms.txt, so the
// visible page, search-result rich snippets and AI assistants never disagree.

/** The hero: what Lictory is, in the words the README and docs home reuse. */
export const heroTitle = "From idea to merged code.";
export const heroLead =
  "Use Work & Spaces to plan software, or run a crew of coding agents on your own machines with the Factory. Use both to take one work item from the first idea to a merged change.";

/** The roles a new agent starts from (packages/core/src/factory/roles.ts). */
export const roleTemplates = [
  "Developer",
  "Reviewer",
  "Issue triager",
  "Planner",
  "On-call",
  "Analyst",
  "Scribe",
] as const;

/** The loop every piece of work follows, and the gate that ends each stage. */
export const loopStages: ReadonlyArray<{
  name: string;
  title: string;
  body: string;
  /** Who lets the work past this stage: a person, or evidence. */
  gate: { by: "person" | "evidence"; text: string };
}> = [
  {
    name: "Conversation",
    title: "Talk where the work starts",
    body: "Channels, threads and direct messages, with agents as members.",
    gate: {
      by: "person",
      text: "A person promotes a message into a proposal, a decision or a discussion.",
    },
  },
  {
    name: "Specification",
    title: "Agree on what to build",
    body: "Product, engineering, QA and agents refine one specification until its readiness checks pass.",
    gate: {
      by: "person",
      text: "People approve a revision and merge the breakdown. Agents never approve.",
    },
  },
  {
    name: "Agents",
    title: "Hand ready work to agents",
    body: "One agent or a crew works on your machines, each attempt in its own container. Follow it live in the Workspace.",
    gate: {
      by: "person",
      text: "An agent that needs an answer or a permission asks a person and waits.",
    },
  },
  {
    name: "Code",
    title: "Review the code",
    body: "Pull requests from GitHub, GitLab or Bitbucket link to the item. CI and a reviewer agent check every commit.",
    gate: {
      by: "person",
      text: "A person merges, or Autopilot does when every required check passes.",
    },
  },
  {
    name: "Shipped",
    title: "Ship with evidence",
    body: "Done when the Definition of Done passes, with the revision it delivered.",
    gate: {
      by: "evidence",
      text: "Merged pull requests and green checks, never an agent’s report.",
    },
  },
];

export type ModuleId =
  "work" | "factory" | "channels" | "code" | "intelligence";

/**
 * The product: two parts an organization turns on, and what connects them.
 * All of them are surfaces over one data model and one permission check.
 */
export const modules: ReadonlyArray<{
  id: ModuleId;
  name: string;
  /** A part an organization turns on, or what connects them. */
  group: "part" | "connects";
  summary: string;
  features: readonly string[];
  /** What the part needs when it is used without the other one. */
  alone?: string;
}> = [
  {
    id: "work",
    name: "Work & Spaces",
    group: "part",
    summary: "Agree on what to build, plan it, and write down what you know.",
    features: [
      "Specifications with revisions, diffs and approvals",
      "Boards, backlog, sprints, cycles and estimates",
      "Pages the team edits live or changes through review",
      "Litto finds gaps and proposes changes; people decide",
    ],
    alone: "On its own, it needs a language model and no machine.",
  },
  {
    id: "factory",
    name: "Factory",
    group: "part",
    summary: "Give a task to one agent or a crew, and review what they change.",
    features: [
      "A lead with up to eight agents, or several solutions side by side",
      "A live Workspace: conversations, files, changes and terminal",
      "Your choice of coding tool and model, per agent or per task",
      "Spend by task, person and agent, with budgets that hold work",
    ],
    alone: "On its own, it needs a repository, a machine and a model.",
  },
  {
    id: "channels",
    name: "Channels",
    group: "connects",
    summary: "Team chat for people and agents.",
    features: [
      "Mention agents by handle",
      "Promote a message into a proposal or a decision",
      "Live cards for items, pull requests and sessions",
    ],
  },
  {
    id: "code",
    name: "Code",
    group: "connects",
    summary: "Pull requests, issues and checks, linked to work items.",
    features: [
      "GitHub, GitLab and Bitbucket, cloud or self-managed",
      "Linked when a branch or pull request names PAY-142",
      "The code host owns every mirrored field",
    ],
  },
  {
    id: "intelligence",
    name: "Lictory Intelligence",
    group: "connects",
    summary: "Your models, your context, agents’ memory and Litto.",
    features: [
      "A cloud provider, or a model on your own servers",
      "Context for the organization, each project and each team",
      "Notes agents keep, as information and never instructions",
    ],
  },
];

/** How a lead and its crew can take a task (factory/crew in the docs). */
export const waysOfWorking: ReadonlyArray<{ name: string; body: string }> = [
  { name: "One agent", body: "The lead does the whole task." },
  {
    name: "With its crew",
    body: "The lead hands out parts and puts the work together.",
  },
  {
    name: "Several try, the best wins",
    body: "Each agent solves the task on its own. The lead picks one and says why; you can pick another.",
  },
  {
    name: "Build, then review",
    body: "Other agents review the change. The lead fixes what they find, for up to three rounds.",
  },
];

/** What holds for every task in the Factory. */
export const factoryFacts: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "Your machines",
    body: "A Linux server, or a Mac, Windows or Linux computer with Docker. It connects out, so you open no port.",
  },
  {
    title: "A container per attempt",
    body: "No root, no Docker socket. If the machine stops, another continues from the last checkpoint.",
  },
  {
    title: "Git access stays outside",
    body: "The machine checks out and pushes the code. The agent never holds the repository’s credentials.",
  },
  {
    title: "Budgets that stop work",
    body: "Set a daily or monthly limit for the organization, a project or an agent. At the limit, work waits.",
  },
];

/**
 * Agents with a job: the examples the landing page shows as agent cards and
 * llms.txt lists. Every trigger is one Lictory has (a schedule, an event of
 * the responsibility catalog, or the Build policy's dispatcher).
 */
export const agentJobs: ReadonlyArray<{
  role: string;
  agent: string;
  owner: string;
  /** Where it works: in Lictory (hosted) or on a machine. */
  workplace: string;
  trigger: { kind: "schedule" | "event" | "ready"; text: string };
  task: string;
  /** What it reads beyond Lictory, if anything. */
  reads?: string;
  /** For an agent on a machine: its coding tool and machine. */
  runsOn?: string;
  last: { tone: "ok" | "wait" | "run"; text: string };
}> = [
  {
    role: "Analyst",
    agent: "Ledger",
    owner: "Maya Chen",
    workplace: "In Lictory",
    trigger: { kind: "schedule", text: "Weekdays at 09:00" },
    task: "Summarize yesterday’s product analytics in #product.",
    reads: "Product analytics, through a connector",
    last: { tone: "ok", text: "Posted in #product at 09:04" },
  },
  {
    role: "Issue triager",
    agent: "Sift",
    owner: "Jonas Weber",
    workplace: "In Lictory",
    trigger: { kind: "event", text: "When an issue is opened" },
    task: "Find related work and import the issue into the right project.",
    last: { tone: "ok", text: "Imported issue #87 as PAY-151" },
  },
  {
    role: "On-call",
    agent: "Beacon",
    owner: "Theo Martin",
    workplace: "In Lictory",
    trigger: { kind: "event", text: "When checks fail on main" },
    task: "Read the errors and metrics, find the likely cause, report in #ops.",
    reads: "Error tracking and metrics, through connectors",
    last: { tone: "wait", text: "Waiting on Theo to approve a tool call" },
  },
  {
    role: "Developer",
    agent: "Forge",
    owner: "Priya Shah",
    workplace: "On a machine",
    trigger: { kind: "ready", text: "When work is ready, under Build" },
    task: "Claim the item, write the code, open the pull request, answer review.",
    runsOn: "Claude Code on build-01",
    last: { tone: "run", text: "Working on PAY-148 · #318" },
  },
];

/** What every agent at work has beyond its job, set by its owner or an admin. */
export const agentFacts: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "Steering",
    body: "Its owner’s instructions for every session, versioned. Each session records the version it got.",
  },
  {
    title: "Memory",
    body: "Notes it keeps for its next sessions, private to its owner and admins. Information, never instructions.",
  },
  {
    title: "Connectors",
    body: "Analytics, error tracking or a support desk, through MCP servers an admin turns on tool by tool.",
  },
];

/**
 * The coding tools a machine can run
 * (packages/machine-protocol/src/profiles.ts, `codingTools`).
 */
export const codingTools = [
  "Claude Code",
  "Codex",
  "GitHub Copilot",
  "OpenCode",
  "Pi",
] as const;

/** A project's autonomy policy: how much the factory does by itself. */
export const autonomyLevels: ReadonlyArray<{
  name: string;
  isDefault?: boolean;
  body: string;
}> = [
  {
    name: "Assist",
    isDefault: true,
    body: "Agents help when asked. People start every session.",
  },
  {
    name: "Build",
    body: "Ready items go to agents automatically. People merge.",
  },
  {
    name: "Autopilot",
    body: "As Build, and Lictory merges an agent’s code pull request when every required check passes.",
  },
];

/** Why agents can be left to work: the rules no message or model can bend. */
export const trustPrinciples: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "An accountable person",
    body: "Every agent has an owner and a scope, and never more than its owner’s permissions.",
  },
  {
    title: "Text is never permission",
    body: "A message, issue, comment or model output authorizes nothing.",
  },
  {
    title: "Approvals belong to revisions",
    body: "Only people approve. An approval names its revision and goes stale when the text changes.",
  },
  {
    title: "Done is evidence",
    body: "Merged pull requests and green checks move items to done, not an agent’s report.",
  },
  {
    title: "Keys stay out of the container",
    body: "The machine handles git. With a provider key, the agent gets a temporary one and yours stays on the server.",
  },
  {
    title: "Every action on the record",
    body: "Who did what, on which revision, through which agent. Autopilot merges name the admin who set the policy.",
  },
];

/** What a team needs, where it usually lives, and where it lives in Lictory. */
export const stackRows: ReadonlyArray<{
  need: string;
  stack: string;
  lictory: string;
}> = [
  {
    need: "Talk about the work",
    stack: "A chat app. Decisions get lost in scrollback.",
    lictory:
      "Channels, where what matters becomes a proposal, a decision or an anchored discussion.",
  },
  {
    need: "Agree on what to build",
    stack: "A wiki page or issue that anyone can edit after review.",
    lictory:
      "Specifications with revisions, diffs and revision-bound approvals.",
  },
  {
    need: "Plan and track delivery",
    stack: "An issue tracker, linked to the documents by hand.",
    lictory:
      "Delivery items that record their source revision, on the same boards.",
  },
  {
    need: "Run agents",
    stack:
      "Coding tools on each developer’s laptop, each with its own keys, bill and history.",
    lictory:
      "Agents with an owner and a budget, on machines you connect. The team follows, steers and reviews the work together.",
  },
  {
    need: "Keep what the team knows",
    stack: "A separate wiki with its own permissions.",
    lictory: "Spaces, with the same reviewed history as specifications.",
  },
  {
    need: "Permissions and audit",
    stack: "One set per tool, reconciled by an administrator.",
    lictory: "One permission check for people and agents, one history.",
  },
];

/** Capabilities named in structured data: only what the page itself says. */
export const featureList: readonly string[] = [
  ...modules.map((module) => `${module.name}: ${module.summary}`),
  ...trustPrinciples.map((principle) => principle.title),
];

export const faqs: ReadonlyArray<{ question: string; answer: string }> = [
  {
    question: "What is Lictory?",
    answer:
      "One self-hosted app for software teams, with two parts. Work & Spaces is for specifications, planning and documentation. The Factory is for coding agents. Use either one or both, and change that later without moving your work.",
  },
  {
    question: "Can we use only the Factory?",
    answer:
      "Yes. Choose it at setup, then connect a repository, a machine and a model. Tasks are ordinary work items, so they are already on the board the day you turn Work & Spaces on.",
  },
  {
    question: "Which coding agents can it run?",
    answer: `${codingTools.slice(0, -1).join(", ")} and ${codingTools.at(-1)}. Connect a provider’s API key or your own model server, or sign in to a Claude, ChatGPT or GitHub Copilot plan on a machine. Agents of one crew can use different tools and models.`,
  },
  {
    question: "What is the Workspace?",
    answer:
      "The live view of a task inside its page: each agent’s conversation, the files, the changes and a terminal. Everyone in the project can open it and write to the agent. The terminal needs a permission of its own. The Workspace is built on the open source T3 Code.",
  },
  {
    question: "Do agents need a machine?",
    answer:
      "Only to write code. Agents that work in Lictory need nothing installed: they use your organization’s model and work with items, pages, channels and the connectors an admin gives them. Coding agents run in containers on machines you connect. Other agents connect over MCP with their own agent token.",
  },
  {
    question: "Do we need an AI provider?",
    answer:
      "Work & Spaces needs a language model for Litto: a cloud provider, or a model server you run. The Factory alone does not. Its agents use the provider key or the coding plan you connect for them.",
  },
  {
    question: "Which AI models can we use? Can they run on our own servers?",
    answer:
      "Cloud: OpenAI, Anthropic, Google Gemini and Vertex AI, Azure OpenAI, Amazon Bedrock, Mistral, xAI, Groq, DeepSeek or OpenRouter. Self-hosted: Ollama, vLLM, LM Studio, llama.cpp or any OpenAI-compatible server, plus Whisper servers such as Speaches or whisper.cpp for dictation.",
  },
  {
    question: "What can a coding agent reach?",
    answer:
      "Its container has the repository, no root and no Docker socket, and shares the machine’s Linux kernel. It can reach the public internet unless you allow only named hosts. Private networks stay closed by default. A coding plan’s sign-in stays on the machine, but the tool that uses it can read it. Use a machine you can dedicate to agents.",
  },
  {
    question: "Can an agent approve a specification or merge code?",
    answer:
      "Never a specification: approvals, accepted scope, resolved discussions and decisions are always a person’s act. Code can be: under Autopilot, which a project admin turns on, Lictory merges an agent’s pull request when every required check passes.",
  },
  {
    question: "Do we have to leave Slack, Jira or GitHub?",
    answer:
      "Slack and GitHub stay: your code stays on GitHub, GitLab or Bitbucket, and a channel can be linked to a Slack channel. With Work & Spaces, Jira goes: boards, backlog and sprints run in Lictory, so one system owns the work from conversation to merged code.",
  },
  {
    question: "Do product people need to understand Git?",
    answer:
      "No. You work with requirements, discussions and approvals. A branch is a proposed change; a pull request brings it back for review.",
  },
];

// Lictory and Jira or Linear, capability by capability: the tables of
// /compare/jira and /compare/linear and of llms-full.txt.

/** "undocumented": we could not find it in the product's own documentation. */
export type ComparisonCell = "yes" | "no" | "partial" | "n/a" | "undocumented";

export type ComparisonRow = {
  feature: string;
  lictory: ComparisonCell;
  jira: ComparisonCell;
  linear: ComparisonCell;
  /** Differentiators are always shown; shared capabilities sit behind "Show all". */
  differentiator?: boolean;
};

export const comparisonProducts = [
  { key: "lictory", label: "Lictory" },
  { key: "jira", label: "Jira" },
  { key: "linear", label: "Linear" },
] as const;

export const comparisonCellText: Record<ComparisonCell, string> = {
  yes: "Yes",
  no: "No",
  partial: "Partial",
  "n/a": "Not applicable",
  undocumented: "Not documented",
};

export const comparisonRows: ComparisonRow[] = [
  {
    feature: "Coding agents on machines you connect, each with an owner",
    lictory: "yes",
    jira: "undocumented",
    linear: "undocumented",
    differentiator: true,
  },
  {
    feature: "Team chat with agents as members",
    lictory: "yes",
    jira: "no",
    linear: "no",
    differentiator: true,
  },
  {
    feature: "Approvals bound to a specific revision",
    lictory: "yes",
    jira: "no",
    linear: "no",
    differentiator: true,
  },
  {
    feature: "Approvals go stale after material edits",
    lictory: "yes",
    jira: "no",
    linear: "no",
    differentiator: true,
  },
  {
    feature: "Accept or reject suggested changes",
    lictory: "yes",
    jira: "no",
    linear: "no",
    differentiator: true,
  },
  {
    feature: "Readiness as evidence-based checks",
    lictory: "yes",
    jira: "partial",
    linear: "no",
    differentiator: true,
  },
  {
    feature: "Durable decision records",
    lictory: "yes",
    jira: "no",
    linear: "no",
    differentiator: true,
  },
  {
    feature: "Specification revisions with diffs",
    lictory: "yes",
    jira: "partial",
    linear: "no",
  },
  {
    feature: "Threads anchored to text ranges",
    lictory: "yes",
    jira: "partial",
    linear: "partial",
  },
  {
    feature: "Lictory Intelligence gap and contradiction finding",
    lictory: "yes",
    jira: "partial",
    linear: "partial",
  },
  {
    feature: "Boards, backlog, sprints and cycles",
    lictory: "yes",
    jira: "yes",
    linear: "yes",
  },
  {
    feature: "Estimates, burndown, velocity",
    lictory: "yes",
    jira: "yes",
    linear: "yes",
  },
  {
    feature: "Open source",
    lictory: "yes",
    jira: "no",
    linear: "no",
    differentiator: true,
  },
  {
    feature: "Run it on your own server",
    lictory: "yes",
    jira: "partial",
    linear: "no",
    differentiator: true,
  },
  {
    feature: "Set up without an admin project",
    lictory: "yes",
    jira: "no",
    linear: "yes",
  },
];
