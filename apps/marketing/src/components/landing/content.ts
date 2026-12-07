
// Landing copy that is also published as structured data and in llms.txt, so the
// visible page, search-result rich snippets and AI assistants never disagree.

/** The hero: what Lictory is, in the words the README and docs home reuse. */
export const heroTitle =
  "One system for people and AI employees. People decide.";
export const heroLead =
  "Your team and its agents talk, agree on what to build, plan it, write and review the code, and ship it, in one product on your own server. No chat app, tracker, wiki and agent scripts to stitch together.";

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
    body: "Agents claim ready items and work on runners your team controls.",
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
  "work" | "spaces" | "intelligence" | "factory" | "channels" | "code";

/**
 * The product: four parts people and agents work in, and what connects them.
 * All of them are surfaces over one data model and one permission check.
 */
export const modules: ReadonlyArray<{
  id: ModuleId;
  name: string;
  /** One of the four parts, or what connects them. */
  group: "part" | "connects";
  summary: string;
  features: readonly string[];
}> = [
  {
    id: "work",
    name: "Lictory Work",
    group: "part",
    summary:
      "Specifications reviewed like code, then delivery on boards, backlogs and iterations.",
    features: [
      "Revisions, diffs and revision-bound approvals",
      "Boards, backlog, sprints, cycles and estimates",
      "Items that record the revision they came from",
    ],
  },
  {
    id: "spaces",
    name: "Lictory Spaces",
    group: "part",
    summary:
      "What your organization, projects and teams know, written together.",
    features: [
      "Edit one live draft together",
      "Publish directly, or review changes as pull requests",
      "Mention work items with their live status",
    ],
  },
  {
    id: "intelligence",
    name: "Lictory Intelligence",
    group: "part",
    summary: "Your models, your context, agents’ memory and Litto.",
    features: [
      "A cloud provider, or a model on your own servers",
      "Context for the organization, each project and each team",
      "Litto finds gaps and proposes changes; people decide",
    ],
  },
  {
    id: "factory",
    name: "Lictory Factory",
    group: "part",
    summary:
      "Agents at work, each with a role, steering, responsibilities and an owner.",
    features: [
      "Work in Lictory, or on runners you control",
      "Run on a schedule or when something happens",
      "A thread to steer each session, and its event log",
    ],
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
  /** Where it works: in Lictory (hosted) or on a runner. */
  workplace: string;
  trigger: { kind: "schedule" | "event" | "ready"; text: string };
  task: string;
  /** What it reads beyond Lictory, if anything. */
  reads?: string;
  /** For an agent on a runner: its harness and machine. */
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
    workplace: "On a runner",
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

/** Coding harnesses a runner can execute (apps/runner/src/harness). */
export const harnesses = [
  "Claude Code",
  "Codex",
  "Lictory’s built-in agent",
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
    title: "Credentials are issued, not stored",
    body: "Each session gets short-lived tokens scoped to its repository. Lictory’s model key stays on the server.",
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
    need: "Write and review code",
    stack: "A code host, wired to the tracker with apps and webhooks.",
    lictory:
      "Your code host stays. Pull requests and checks link to work items.",
  },
  {
    need: "Run coding agents",
    stack:
      "Agent tools per developer, with personal credentials and no record.",
    lictory:
      "Agents with an owner and a scope, on your runners, with per-session credentials.",
  },
  {
    need: "Give agents standing work",
    stack: "Scripts and scheduled jobs with a shared API key.",
    lictory:
      "Responsibilities on a schedule or an event. Each run is a session with an owner.",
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
      "The open-source, self-hosted system where a company’s people and AI agents do all the work: talk, specify, plan, build, review and ship. It has four parts: Lictory Work (specifications reviewed like code, and their delivery), Lictory Spaces (what the team knows), Lictory Intelligence (models, context and memory) and Lictory Factory (agents with roles and responsibilities). Agents do the work between decisions. People make the decisions.",
  },
  {
    question: "Do we need an AI provider?",
    answer:
      "Yes. Litto and every agent run on the model an instance administrator connects at setup: a cloud provider, or a model server you run. Requests go only there.",
  },
  {
    question: "Which AI models can we use? Can they run on our own servers?",
    answer:
      "Cloud: OpenAI, Anthropic, Google Gemini and Vertex AI, Azure OpenAI, Amazon Bedrock, Mistral, xAI, Groq, DeepSeek or OpenRouter. Self-hosted: Ollama, vLLM, LM Studio, llama.cpp or any OpenAI-compatible server, plus Whisper servers such as Speaches or whisper.cpp for dictation.",
  },
  {
    question: "Do agents need a runner?",
    answer:
      "Only to write code. Agents that work in Lictory need nothing installed: they use the model your administrator connected and work with items, pages, channels and the connectors an admin gives them. Coding agents (Claude Code, Codex or Lictory’s built-in agent) run on Linux, macOS or Windows machines you control; other agents connect over MCP with their own agent token.",
  },
  {
    question: "Can an agent approve a specification or merge code?",
    answer:
      "Never a specification: approvals, accepted scope, resolved discussions and decisions are always a person’s act. Code can be: under Autopilot, which a project admin turns on, Lictory merges an agent’s pull request when every required check passes.",
  },
  {
    question: "Do we have to leave Slack, Jira or GitHub?",
    answer:
      "Slack and GitHub stay: your code stays on GitHub, GitLab or Bitbucket, and a channel can be linked to a Slack channel. Jira goes: boards, backlog and iterations run in Lictory, so one system owns the work from conversation to merged code.",
  },
  {
    question: "Do product people need to understand Git?",
    answer:
      "No. You work with requirements, discussions and approvals. A branch is a proposed change; a pull request brings it back for review.",
  },
  {
    question: "How long does setup take?",
    answer:
      "Install on your server with the lictory command and connect a model. Then create an organization and a project, and start with the defaults. Connect a code host and register a runner when agents should write code.",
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
    feature: "Coding agents on runners you register, each with an owner",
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
