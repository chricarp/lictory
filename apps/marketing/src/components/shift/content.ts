import { shift, shiftForkNotice, shiftStatus } from "@lictory/ui/shift";

// The copy of /shift, also published as structured data, Markdown and in
// llms.txt, so the visible page and what search engines and AI assistants
// read never disagree. Every claim follows the Shift code; what has not been
// tried for real is listed in packages/ui/src/shift.ts and shown on the page.

export const shiftHero = {
  title: "Coding agents on your servers. Merges on your terms.",
  lead: "Describe a job in the browser. An agent does it in a sandbox on a machine you own, asks when it is unsure and opens a pull request. Nothing merges until your gates pass.",
  cardTitle: "Coding agents on your own servers",
  card: "Sandboxed jobs, merge gates and budgets. Open source.",
} as const;

export const shiftAudience: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "Your team outgrew laptops",
    body: "Agents run on shared machines and keep working when somebody closes a lid. Everyone sees the same jobs.",
  },
  {
    title: "Your code stays with you",
    body: "Hub, machines and git credentials are yours. Prompts go to the model provider you connect, or to a model server you run.",
  },
  {
    title: "You answer for what they cost and merge",
    body: "Budgets stop work before the next call. Every start, answer, approval and merge has a name in the audit log.",
  },
];

/** One day with it, in the order it happens. */
export const shiftDay: ReadonlyArray<{
  time: string;
  title: string;
  body: string;
  /** Who acts: a person, or the factory by a rule a person set. */
  by: "person" | "factory";
  note: string;
}> = [
  {
    time: "06:00",
    title: "A schedule starts",
    body: "“Update dependencies” runs before anyone is in.",
    by: "factory",
    note: "Somebody set the schedule. It runs in their name.",
  },
  {
    time: "09:10",
    title: "You start a job",
    body: "“Allow partial refunds”, a few sentences, the Payments project.",
    by: "person",
    note: "Or label an issue, or use the command line.",
  },
  {
    time: "09:40",
    title: "The agent asks",
    body: "It wants to run a migration. You see the exact command.",
    by: "person",
    note: "Allow once or deny, also from your phone.",
  },
  {
    time: "11:20",
    title: "A check fails",
    body: "Under Build, the agent gets the failure and works on, on the same branch.",
    by: "factory",
    note: "Three times by default, then it waits for you.",
  },
  {
    time: "15:50",
    title: "You merge",
    body: "Checks are green and a colleague approved this commit.",
    by: "person",
    note: "A new commit would need both again.",
  },
];

/** How it stays under people’s control. */
export const shiftControls: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "It asks first",
    body: "A profile decides what waits for a person: every edit and command, commands only, what the agent finds risky, or nothing.",
  },
  {
    title: "Evidence belongs to a commit",
    body: "Checks and approvals count for the exact commit on the branch. The merge names that commit and is refused if anything moved.",
  },
  {
    title: "One sandbox per attempt",
    body: "A container without root, with a read-only system. Its only way out is a proxy that refuses private networks.",
  },
  {
    title: "No keys inside",
    body: "The agent holds no git credential, and provider keys stay on the hub. It gets a model key that ends with the attempt.",
  },
  {
    title: "Budgets that stop",
    body: "Daily or monthly, in dollars or tokens, for the organization or a project. Once spent, nothing starts and no model answers.",
  },
  {
    title: "A record of who",
    body: "Starts, answers, approvals, merges and settings. Filter it, export it, or send it to your log system, signed.",
  },
];

export const shiftFacts: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "One hub",
    body: "Console, queue and model gateway in one container, beside PostgreSQL. 1 GB of memory.",
  },
  {
    title: "Any number of nodes",
    body: "Linux machines with Docker. They connect out, so they need no open port. Group them in pools.",
  },
  {
    title: "The agents you know",
    body: "Claude Code, Codex, GitHub Copilot, OpenCode and Pi are installed. Add others in an image of your own.",
  },
  {
    title: "Machines may die",
    body: "Work is saved to your repository every three minutes. Another node goes on from there.",
  },
];

/** Shift alone, Lictory alone, both: which one a team needs. */
export const shiftWays: ReadonlyArray<{
  name: string;
  when: string;
  points: readonly string[];
}> = [
  {
    name: "Shift alone",
    when: "You plan elsewhere and want agents to do the coding.",
    points: [
      "Jobs from the browser, issues, schedules, the command line or MCP",
      "Shift opens the pull request and holds the merge gates",
      "GitHub or GitLab",
    ],
  },
  {
    name: "Lictory alone",
    when: "You want one place to talk, specify, plan and ship.",
    points: [
      "Specifications, boards, channels, Spaces and agents",
      "Coding agents on machines that run lictory-runner",
      "Nothing of Shift to install",
    ],
  },
  {
    name: "Both",
    when: "You plan in Lictory and have a fleet to run.",
    points: [
      "Shift joins Lictory as one of its runners",
      "Lictory assigns the work and decides reviews, merges and Done",
      "Shift brings sandboxes, pools, models and budgets",
    ],
  },
];

export const shiftFaqs: ReadonlyArray<{ question: string; answer: string }> = [
  {
    question: "Which models can it use?",
    answer:
      "Anthropic, OpenAI, Google Gemini, Azure, Amazon Bedrock, Google Vertex AI and OpenRouter, or a server of yours that speaks the OpenAI or Anthropic protocol, such as vLLM or Ollama. An agent can only use a connection whose protocol it speaks.",
  },
  {
    question: "Can we use our own subscriptions?",
    answer:
      "Yes, within limits. A Claude Code, Copilot or Kiro sign-in serves only jobs its owner starts. Schedules, issues and colleagues need a company credential. Jobs can read a sign-in token, unlike a provider key.",
  },
  {
    question: "Can it merge by itself?",
    answer:
      "Only under Autopilot, which a project’s maintainer turns on. It needs at least one required check, and a person’s approval whenever a protected file changed. Assist, the default, leaves every merge to a person.",
  },
  {
    question: "Is a container enough to hold a hostile agent?",
    answer:
      "It shares the machine’s kernel, so keep nothing else on a node. Agents reach the internet unless you name the allowed hosts, and what they can read, they can send. The security page says what the sandbox does and does not hold.",
  },
  {
    question: "Is it free?",
    answer: `Yes. ${shift.name} is ${shift.license} licensed. You pay for your machines and your models.`,
  },
  {
    question: "How does it relate to T3 Code?",
    answer: `${shiftForkNotice} It uses the fork to run the agents; the hub, the nodes and the console are its own.`,
  },
];

const bullets = (items: ReadonlyArray<{ title: string; body: string }>) =>
  items.map(({ title, body }) => `- **${title}.** ${body}`).join("\n");

/** The page's copy as Markdown, below its heading. */
export const shiftMarkdown = () => `${shiftHero.lead}

## Who it is for

${bullets(shiftAudience)}

## A day with it

${shiftDay
  .map(
    ({ time, title, body, note }) => `- **${time}, ${title}.** ${body} ${note}`,
  )
  .join("\n")}

## Under your control

${bullets(shiftControls)}

## On your machines

${bullets(shiftFacts)}

## With Lictory, or without

${shiftWays
  .map(
    ({ name, when, points }) =>
      `### ${name}\n\n${when}\n\n${points.map((point) => `- ${point}`).join("\n")}`,
  )
  .join("\n\n")}

## Where it stands

${shiftStatus.summary} ${shiftStatus.tested} Not yet proven:

${shiftStatus.unproven.map((item) => `- ${item}`).join("\n")}

## Frequently asked questions

${shiftFaqs.map(({ question, answer }) => `### ${question}\n\n${answer}`).join("\n\n")}`;
