// The landing page's copy, also published as metadata, structured data and in
// llms.txt, so the visible page, search results and AI assistants never
// disagree. Below it, the facts only llms.txt tells.

export const headline = [
  "Your tracker, docs,",
  "chat and coding",
  "agents.",
  "One app.",
] as const;
export const heroTitle = headline.join(" ");
export const heroLead =
  "Lictory replaces Jira, Linear, Confluence, Notion, Slack and Google Chat. In the Factory, coding agents build what your team agreed on.";

/** What people paste into their coding agent; lictory.com/agents.md answers. */
export const agentPrompt =
  "Read https://lictory.com/agents.md. What should we do to set up Lictory in our company?";

export const replaces = {
  Work: "Jira and Linear",
  Spaces: "Confluence and Notion",
  Channels: "Slack and Google Chat",
} as const;

export const factoryLead =
  "Dev asks Forge to wait a minute between tries. Reviewer checks for double charges and Tester checks the last try.";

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

/** How a team can take a change from conversation to delivery. */
export const loopStages: ReadonlyArray<{
  name: string;
  title: string;
  body: string;
  gate: string;
}> = [
  {
    name: "Conversation",
    title: "Talk where the work starts",
    body: "Channels, threads and direct messages, with agents as members.",
    gate: "A person promotes a message into a proposal, a decision or a discussion.",
  },
  {
    name: "Specification",
    title: "Agree on what to build",
    body: "Product, engineering, QA and agents refine one specification until its readiness checks pass.",
    gate: "People approve a revision and merge the breakdown. Agents never approve.",
  },
  {
    name: "Agents",
    title: "Hand ready work to agents",
    body: "One agent or a crew works on a machine you connect. Each attempt runs in its own container. Follow it live in the Workspace.",
    gate: "When an agent asks a question or requests permission, it waits for a person to respond.",
  },
  {
    name: "Code",
    title: "Review the code",
    body: "Link a pull request from GitHub, GitLab or Bitbucket Cloud to the item. Your code host can run CI. With Build or Autopilot, you can assign a reviewer agent to check new commits.",
    gate: "A person merges, or Autopilot merges an agent’s change once CI and all other required checks pass.",
  },
  {
    name: "Shipped",
    title: "Ship with evidence",
    body: "A project can require a merged pull request, passing checks, review or verified acceptance criteria.",
    gate: "An item moves to Done when the project’s checks pass. Without checks, people move it by hand.",
  },
];

/**
 * The product: two parts an organization turns on, and what connects them.
 * All of them are surfaces over one data model and one permission check.
 */
export const modules: ReadonlyArray<{
  name: string;
  /** A part an organization turns on, or what connects them. */
  group: "part" | "connects";
  summary: string;
  features: readonly string[];
  /** What the part needs when it is used without the other one. */
  alone?: string;
}> = [
  {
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
    name: "Factory",
    group: "part",
    summary: "Give a task to one agent or a crew, and review what they change.",
    features: [
      "A lead with up to eight agents, or several solutions side by side",
      "A live Workspace with files and changes, plus a terminal for people with access",
      "Your choice of coding tool and model, per agent or per task",
      "Spend by task, person and agent, with budgets that hold work",
    ],
    alone: "On its own, it needs a repository, a machine and a model.",
  },
  {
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
    name: "Code",
    group: "connects",
    summary: "Pull requests, issues and checks, linked to work items.",
    features: [
      "GitHub and GitLab, cloud or self-managed, and Bitbucket Cloud",
      "Linked when a branch or pull request names BIL-42",
      "The code host owns every mirrored field",
    ],
  },
  {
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
    body: "No root or Docker socket. If the machine goes offline, another available machine can continue from the last save.",
  },
  {
    title: "Git access stays outside",
    body: "The machine checks out the repository and pushes the branch. Keep repository credentials out of the agent’s environment.",
  },
  {
    title: "Budgets that stop work",
    body: "Limit spending or tokens per day or month for an organization, project or agent. At the limit, agents wait. A call in progress can exceed it.",
  },
];

/**
 * Example agents in llms-full.txt. Each trigger exists in Lictory
 * (a schedule, an event in the responsibility catalog, or the Build policy).
 */
export const agentJobs: ReadonlyArray<{
  role: string;
  /** Where it works: in Lictory (hosted) or on a machine. */
  workplace: string;
  trigger: string;
  task: string;
  /** What it reads beyond Lictory, if anything. */
  reads?: string;
}> = [
  {
    role: "Analyst",
    workplace: "In Lictory",
    trigger: "Weekdays at 09:00",
    task: "Summarize yesterday’s product analytics in #product.",
    reads: "Product analytics, through a connector",
  },
  {
    role: "Issue triager",
    workplace: "In Lictory",
    trigger: "When an issue is opened",
    task: "Find related work and import the issue into the right project.",
  },
  {
    role: "On-call",
    workplace: "In Lictory",
    trigger: "When required checks fail",
    task: "Read the errors and metrics, find the likely cause, report in #ops.",
    reads: "Error tracking and metrics, through connectors",
  },
  {
    role: "Developer",
    workplace: "On a machine",
    trigger: "When Build assigns a ready item",
    task: "Write the code, open the pull request and respond to review.",
  },
];

/** What owners and administrators can configure for agents. */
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
    body: "Agents working in Lictory can use MCP tools an administrator enables and the owner connects.",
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
    body: "People assign work items to coding agents and merge changes.",
  },
  {
    name: "Build",
    body: "Lictory assigns eligible items to the project’s implementer agents. People merge.",
  },
  {
    name: "Autopilot",
    body: "As Build, plus automatic merges of agent pull requests when CI passes on the latest commit and all required reviews and checks pass.",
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
    body: "Only people approve specifications. A material change requires fresh approval.",
  },
  {
    title: "Done is evidence",
    body: "The project sets the checks for Done. A person with permission can pass a check by hand for one revision and record why.",
  },
  {
    title: "Provider keys stay on the server",
    body: "With a provider key, the agent receives a temporary key. Coding plan logins stay on the machine, where the agent can read them.",
  },
  {
    title: "An audit trail",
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
  ...Object.entries(replaces).map(
    ([name, tools]) => `${name} replaces ${tools}.`,
  ),
  `Factory. ${factoryLead}`,
];

export const faqs: ReadonlyArray<{ question: string; answer: string }> = [
  {
    question: "What does it cost?",
    answer: "The software is free. You pay for your server and your models.",
  },
  {
    question: "Can we switch gradually?",
    answer:
      "Use Work & Spaces, the Factory or both. You can sync channels with Slack and keep your code on GitHub, GitLab or Bitbucket Cloud.",
  },
  {
    question: "Can an agent merge code?",
    answer:
      "No. People merge, or Lictory does it under an administrator’s Autopilot policy when every required check passes.",
  },
  {
    question: "What can a coding agent reach?",
    answer:
      "The repository in its container and the public internet. No root, no Docker socket, no private network by default.",
  },
];
