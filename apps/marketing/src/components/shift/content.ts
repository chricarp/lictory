import { shift, shiftForkNotice, shiftStatus } from "@lictory/ui/shift";
import { shiftCommands } from "@lictory/ui/shift-release";

// The copy of /shift, also published as structured data, Markdown and in
// llms.txt, so the visible page and what search engines and AI assistants
// read never disagree. Every claim follows the Shift code; what has not been
// tried for real is listed in packages/ui/src/shift.ts and shown on the page.

type Entry = { title: string; body: string };

export const shiftHero = {
  title: "Run coding agents on your own servers.",
  promise: "Merge what you checked.",
  lead: "For teams that run more agents than they can watch: Claude Code, Codex, Copilot, OpenCode and Pi. Each change shows its checks, its reviews and what is still open.",
  whyNow:
    "Agents now work long enough to be left alone. A laptop goes to sleep, and a hosted agent keeps your transcripts with its vendor.",
  card: "Merge what you checked. Open source.",
} as const;

/** Why not what a team has today. */
export const shiftReasons: readonly Entry[] = [
  {
    title: "Not on a laptop",
    body: "Jobs run on shared machines, day and night. Close the lid and they go on.",
  },
  {
    title: "Not in somebody else’s cloud",
    body: "The agent’s loop, transcripts and git credentials stay on your servers. Code goes to your code host, and with the prompts to the model you choose.",
  },
  {
    title: "Not on the agent’s word",
    body: "Checks and approvals count for one commit. Every change says what is still open.",
  },
];

/** The first thing worth having it for. */
export const shiftNight = {
  title: "When main breaks, have a fix ready",
  lead: "Main fails in the evening. In the morning there is a change to review, or the reason why there is none.",
  steps: [
    {
      title: "It runs again first",
      body: "Passed the second time, it is flaky: Shift names the tests and starts no agent. A workflow that says it deploys is not run again.",
    },
    {
      title: "Still red, one agent starts",
      body: "It gets both results and ends with one of three: fixed, flaky or not ours.",
    },
    {
      title: "You merge the fix",
      body: "It comes as a pull request with its checks. If main is still red after that, Work and the alerts say so.",
    },
  ] as readonly Entry[],
} as const;

/** Several providers at once, on every machine. */
export const shiftFleet = {
  title: "All your providers, on all your machines",
  lead: "API keys, plans and your own model servers, side by side. One page shows what is out of date or signed out.",
  facts: [
    {
      title: "Sign in from one page",
      body: "Connect a Claude, ChatGPT or Copilot plan and sign in on each machine, in the vendor’s own program. No real plan has been tried yet.",
    },
    {
      title: "Kept up to date",
      body: "A new version of a coding agent goes to one machine of a pool first. The others follow after a good job there, or an hour. You can go back at once.",
    },
    {
      title: "Your plan stays yours",
      body: "Its login stays on the machine and serves only jobs you start. Vendors limit what a plan may be used for, so check your terms.",
    },
  ] as readonly Entry[],
} as const;

/** Three tests, each shown with what it looked like, and what it takes. */
export const shiftProofs = {
  machine: {
    title: "Kill the machine",
    body: "Unfinished work is saved to your repository. When a machine is silent for 90 seconds, another continues from the last save.",
    note: "Needs two machines. Shown: a test run with a scripted model.",
  },
  commit: {
    title: "Push one more commit",
    body: "The approval falls away, and the Merge button with it. Shift merges exactly the commit that met your rules, or nothing.",
    note: "Needs a connected code host. Shown: sample data.",
  },
  keys: {
    title: "Look for a key",
    body: "An agent has no git credential and no provider key. It gets one for Shift’s model gateway, which ends with its run.",
    note: "Works in any job with an API key. With a subscription, a job can read its login.",
  },
} as const satisfies Record<string, Entry & { note: string }>;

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
    body: "From labeled issues, schedules, a webhook, the command line or another agent.",
  },
  {
    title: "Red checks go back",
    body: "So do requested changes. The agent repairs its change up to three times, then it is yours. It can do the same for pull requests people opened.",
  },
  {
    title: "Budgets stop it",
    body: "In dollars or tokens, by day or month. Once spent, no job starts and the gateway stops answering. Only a running job on a coding tool’s own sign-in goes on.",
  },
];

export const shiftFaqs: ReadonlyArray<{ question: string; answer: string }> = [
  {
    question: "What does it need?",
    answer:
      "Linux and Docker. The hub takes 1 GB of memory and brings PostgreSQL, or uses a version 17 of yours. A machine for agents takes 4 GB and two cores per job. One server can be both to begin with.",
  },
  {
    question: "Which models can it use?",
    answer:
      "Anthropic, OpenAI, Google Gemini, Azure, Amazon Bedrock, Google Vertex AI and OpenRouter, or a server of yours that speaks the OpenAI or Anthropic protocol. You can connect several at once. Claude, ChatGPT and Copilot plans are built in too, but not tried with a real account yet, and their jobs can read the login.",
  },
  {
    question: "Can it merge by itself?",
    answer:
      "Only in projects where you allow it. It then needs a required check that passed, and a person for protected files. Pull requests that people opened it never merges by itself.",
  },
  {
    question: "What happens to our secrets?",
    answer:
      "A secret for setup is not given to the agent. Shift looks for it in what setup leaves behind and in every commit, and pushes none that has it. One you give to the agent, it can read.",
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

/** The last word of /shift and the first section of /shift/download. */
export const shiftTry = {
  title: "Try it on your computer",
  lead: "One command, on Linux or a Mac with Docker and Compose. It brings a machine and a small repository whose tests fail, for an agent to repair. You need a key for a model.",
} as const;

const bullets = (items: readonly Entry[]) =>
  items.map(({ title, body }) => `- **${title}.** ${body}`).join("\n");

/** The page's copy as Markdown, below its heading. */
export const shiftMarkdown =
  () => `**${shiftHero.title} ${shiftHero.promise}** ${shiftHero.lead}

${shiftHero.whyNow}

${bullets(shiftReasons)}

## ${shiftNight.title}

${shiftNight.lead}

${bullets(shiftNight.steps)}

## ${shiftFleet.title}

${shiftFleet.lead}

${bullets(shiftFleet.facts)}

## Try to break it

${Object.values(shiftProofs)
  .map(({ title, body, note }) => `- **${title}.** ${body} ${note}`)
  .join("\n")}

\`\`\`text
${shiftKeysSession}
\`\`\`

## One list of what needs you

${bullets(shiftWork)}

## Where it stands

${shiftStatus.summary} ${shiftStatus.tested} Not tried yet:

${shiftStatus.untried.map((item) => `- ${item}`).join("\n")}

## Questions

${shiftFaqs.map(({ question, answer }) => `### ${question}\n\n${answer}`).join("\n\n")}

## ${shiftTry.title}

${shiftTry.lead}

\`\`\`sh
${shiftCommands.try}
\`\`\`

${shift.name} is ${shift.license} licensed.`;
