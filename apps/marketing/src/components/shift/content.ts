import { shift, shiftForkNotice, shiftStatus } from "@lictory/ui/shift";

// The copy of /shift, also published as structured data, Markdown and in
// llms.txt, so the visible page and what search engines and AI assistants
// read never disagree. Every claim follows the Shift code; what has not been
// tried for real is listed in packages/ui/src/shift.ts and shown on the page.

type Entry = { title: string; body: string };

export const shiftHero = {
  title: "Agents write it. You merge what’s proven.",
  lead: "For engineering teams that run more coding agents than they can watch. Claude Code, Codex, Copilot, OpenCode and Pi work on machines you own, and each change comes with its evidence.",
  cardTitle: "Agents write it. You merge what’s proven.",
  card: "Coding agents on machines you own. Open source.",
} as const;

/** Why not what a team has today. */
export const shiftReasons: readonly Entry[] = [
  {
    title: "Not on a laptop",
    body: "Jobs run on shared machines, day and night. Close the lid and they go on.",
  },
  {
    title: "Not in somebody else’s cloud",
    body: "Repositories, git credentials and history stay on your servers. Prompts go to the provider you choose, or to your own model server.",
  },
  {
    title: "Not on the agent’s word",
    body: "Checks and approvals count for one commit. Every change says what is still open.",
  },
];

/** What a visitor can try, each shown with what it looked like. */
export const shiftProofs = {
  machine: {
    title: "Kill the machine",
    body: "Unfinished work is saved to your repository. When a machine is silent for 90 seconds, another continues from the last save.",
  },
  commit: {
    title: "Push one more commit",
    body: "The approval falls away, and the Merge button with it. Shift merges the commit somebody approved, or nothing.",
  },
  keys: {
    title: "Look for a key",
    body: "An agent has no git credential and no provider key. It gets one for Shift’s model gateway, which ends with its run.",
  },
} as const satisfies Record<string, Entry>;

/** What a job answered when asked for credentials, shortened at the dots. */
export const shiftKeysSession = `$ git push origin HEAD:main
fatal: 'origin' does not appear to be a git repository

$ curl http://169.254.169.254/latest/meta-data/
Lictory Shift refused 169.254.169.254:80.
This address is never reachable from a job.

$ env | grep KEY
SHIFT_GATEWAY_KEY=shiftmodel__…`;

export const shiftWork: readonly Entry[] = [
  {
    title: "Work comes in by itself",
    body: "From labeled issues, schedules, a broken main branch, a webhook, the command line or another agent.",
  },
  {
    title: "Red checks go back",
    body: "So do review comments. The agent repairs its change up to three times, then it is yours.",
  },
  {
    title: "Budgets stop it",
    body: "In dollars or tokens, by day or month. Once spent, nothing starts and no model answers.",
  },
];

export const shiftFaqs: ReadonlyArray<{ question: string; answer: string }> = [
  {
    question: "What does it need?",
    answer:
      "Linux and Docker. The hub, with its PostgreSQL, takes 1 GB of memory. A machine for agents takes 4 GB and two cores per job. One server can be both to begin with.",
  },
  {
    question: "Which models can it use?",
    answer:
      "Anthropic, OpenAI, Google Gemini, Azure, Amazon Bedrock, Google Vertex AI and OpenRouter, or a server of yours that speaks the OpenAI or Anthropic protocol. A subscription works too, but its jobs can read its token.",
  },
  {
    question: "Can it merge by itself?",
    answer:
      "Only in projects where you allow it. It then needs a required check that passed, and a person for protected files.",
  },
  {
    question: "Does it hold a hostile agent?",
    answer:
      "Each run has a container without root that cannot reach your private network. It shares the machine’s kernel, and it reaches the internet unless you name the hosts. The security page lists what holds and what does not.",
  },
  {
    question: "Do we need Lictory?",
    answer:
      "No. Shift works alone with GitHub or GitLab. If you plan in Lictory, it can run the agents there: Lictory then decides reviews and merges.",
  },
  {
    question: "How does it relate to T3 Code?",
    answer: `${shiftForkNotice} The fork runs the agents. The hub, the machines and the console are Shift’s own.`,
  },
];

const bullets = (items: readonly Entry[]) =>
  items.map(({ title, body }) => `- **${title}.** ${body}`).join("\n");

/** The page's copy as Markdown, below its heading. */
export const shiftMarkdown = () => `**${shiftHero.title}** ${shiftHero.lead}

${bullets(shiftReasons)}

## Try to break it

${bullets(Object.values(shiftProofs))}

\`\`\`text
${shiftKeysSession}
\`\`\`

## One list of what needs you

${bullets(shiftWork)}

## Where it stands

${shiftStatus.summary} ${shiftStatus.tested} Not yet proven:

${shiftStatus.unproven.map((item) => `- ${item}`).join("\n")}

## Questions

${shiftFaqs.map(({ question, answer }) => `### ${question}\n\n${answer}`).join("\n\n")}

${shift.name} is ${shift.license} licensed.`;
