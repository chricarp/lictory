import type { SceneName } from "@lictory/ui/scenes/scene";
import {
  product as findProduct,
  type ProductId,
  type ProductProfile,
} from "@lictory/marketing/content/products";

// Public comparison pages (/compare/[slug]). Claims about other products are
// limited to what their own public websites and documentation say, with the
// sources listed on the product's profile (content/products.ts). Keep the copy
// honest about where they fit better, and leave out what cannot be checked.

/** "undocumented": we could not find it in the product's own documentation. */
export type CapabilityAnswer = "yes" | "no" | "partial" | "undocumented";

/** An answer, or the answer with a few words that qualify it. */
export type CapabilityCell =
  CapabilityAnswer | readonly [answer: CapabilityAnswer, detail: string];

export const capabilityAnswers: Record<CapabilityAnswer, string> = {
  yes: "Yes",
  no: "No",
  partial: "Partial",
  undocumented: "Not documented",
};

export function capabilityCell(cell: CapabilityCell) {
  const [answer, detail] = typeof cell === "string" ? [cell] : cell;
  return { answer, detail, text: capabilityAnswers[answer] };
}

export type CapabilityRow = {
  feature: string;
  lictory: CapabilityCell;
  competitor: CapabilityCell;
};

export type Comparison = {
  /** URL segment after /compare/. */
  slug:
    | "jira"
    | "linear"
    | "lictory-vs-plane"
    | "lictory-vs-openproject"
    | "lictory-vs-taiga"
    | "slack-and-jira";
  competitor: string;
  /** The competitor's profile, for its license, hosting, price and sources. */
  product?: ProductId;
  /** Further profiles when the competitor is a stack of products. */
  alsoProducts?: readonly ProductId[];
  /** Document title and search result headline. */
  title: string;
  description: string;
  /** Visible page heading. */
  headline: string;
  /** The line under its name in the /compare index. */
  summary: string;
  /** One sentence: how the two differ. */
  intro: string;
  /** Who each is for: each entry ends "Choose … if". */
  choose: { lictory: readonly string[]; competitor: readonly string[] };
  /** The table. What both have is shown after the differences. */
  capabilities: readonly CapabilityRow[];
  /**
   * Whether every answer was checked against the competitor's documentation;
   * otherwise the table says it is our understanding.
   */
  documented?: boolean;
  /** At most three differences that matter, each with a picture. */
  differences: ReadonlyArray<{
    scene: SceneName;
    title: string;
    body: string;
  }>;
  /** When the competitor is the better fit. */
  betterFit: string;
  /** At most three questions. */
  faqs: ReadonlyArray<{ question: string; answer: string }>;
  /** ISO date of the last material content change. */
  updated: string;
};

export const comparisons: readonly Comparison[] = [
  {
    slug: "slack-and-jira",
    competitor: "Slack + Jira",
    product: "slack",
    alsoProducts: ["jira"],
    title: "Lictory vs Slack + Jira: chat, specifications and delivery in one",
    description:
      "Lictory compared with Slack and Jira for a software team: chat, reviewed specifications, delivery and coding agents in one self-hosted product.",
    headline: "Lictory vs Slack + Jira",
    summary: "Chat and tickets in one self-hosted app.",
    intro:
      "Teams talk in Slack and track work in Jira. Lictory does both in one self-hosted app, and runs the coding agents too.",
    choose: {
      lictory: [
        "Decisions get lost between the chat and the tickets.",
        "Chat, specifications, work and agents should share one set of permissions.",
        "You can run your own server.",
      ],
      competitor: [
        "Your company has standardized on them.",
        "You depend on their apps, or on Jira’s configurable workflows.",
        "You want services the vendor hosts.",
      ],
    },
    capabilities: [
      {
        feature: "One permission model and history for chat, work and agents",
        lictory: "yes",
        competitor: ["no", "Two products, each with its own"],
      },
      {
        feature: "Specifications with approvals bound to a revision",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Readiness as evidence-based checks",
        lictory: "yes",
        competitor: "partial",
      },
      {
        feature: "Coding agents on machines you connect, each with an owner",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Marketplace of third-party apps",
        lictory: "no",
        competitor: "yes",
      },
      {
        feature: "Channels, threads and direct messages",
        lictory: "yes",
        competitor: "yes",
      },
      {
        feature: "Turn a chat message into a work item",
        lictory: "yes",
        competitor: ["yes", "with the Jira Cloud app for Slack"],
      },
      {
        feature: "Boards, backlog and sprints",
        lictory: "yes",
        competitor: "yes",
      },
    ],
    documented: true,
    differences: [
      {
        scene: "talk",
        title: "A message becomes the work",
        body: "Promote a message into a proposal, a decision or a discussion. It keeps a link back to the conversation. Nobody copies it into a ticket.",
      },
      {
        scene: "gate",
        title: "An approval names a version",
        body: "Reviewers approve one revision of the specification. After a material change, their approval needs another look. A Jira description is edited in place.",
      },
      {
        scene: "crew",
        title: "Agents are members",
        body: "An agent has a name, an owner and a scope. It takes only work that is ready, and asks a person when it needs an answer. Slack and Jira have agent features of their own: check where those run and which keys they hold.",
      },
    ],
    betterFit:
      "Keep them if many teams already depend on them, or if you need their marketplace apps, Jira’s workflow schemes, service management, time tracking or portfolio planning. Lictory is not built for those. It also has no hosted service: you operate the server.",
    faqs: [
      {
        question: "Can Lictory replace Slack and Jira?",
        answer:
          "For many small and medium software teams, yes. Teams that depend on marketplace apps, service management or time tracking usually keep them.",
      },
      {
        question: "Can we keep Slack or Jira for a while?",
        answer:
          "Slack, yes: link a Lictory channel to a Slack channel. Lictory never rewrites a Slack message. Lictory does not connect to Jira, but you can plan in Jira and use only Lictory’s Factory for coding agents.",
      },
      {
        question: "Where does our data live?",
        answer:
          "Lictory runs only on your own server. Slack stores each workspace’s data in one region of its own service, the United States unless the workspace uses data residency.",
      },
    ],
    updated: "2026-12-28",
  },
  {
    slug: "jira",
    competitor: "Jira",
    product: "jira",
    title: "Lictory vs Jira: agree on the work, then let agents build it",
    description:
      "Lictory compared with Jira for specification review, delivery and coding agents, and what moving a team from Jira to Lictory means.",
    headline: "Lictory vs Jira",
    summary: "Agree on the work first, or configure how it is tracked.",
    intro:
      "Jira tracks the work. Lictory tracks it too, gets people to agree on it first, and runs the coding agents that build it.",
    choose: {
      lictory: [
        "People must agree on what gets built before anyone starts.",
        "Coding agents do part of the work, and somebody answers for them.",
        "You want all of it on your own server.",
      ],
      competitor: [
        "Requirements are clear and you need configurable issue tracking.",
        "You depend on Marketplace apps, service management or time tracking.",
        "You want the vendor to host it.",
      ],
    },
    capabilities: [
      {
        feature: "Approvals bound to a specific revision",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Accept or reject suggested changes",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Specification revisions with diffs",
        lictory: "yes",
        competitor: ["partial", "A change history of the description"],
      },
      {
        feature: "Readiness as evidence-based checks",
        lictory: "yes",
        competitor: ["partial", "A status, or a checklist someone ticks"],
      },
      {
        feature: "Coding agents on machines you connect, each with an owner",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Team chat with agents as members",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Workflow validators and transition rules",
        lictory: "no",
        competitor: "yes",
      },
      {
        feature: "Marketplace of third-party apps",
        lictory: "no",
        competitor: "yes",
      },
      {
        feature: "Time tracking",
        lictory: "no",
        competitor: "yes",
      },
      {
        feature: "Boards, backlog and sprints",
        lictory: "yes",
        competitor: "yes",
      },
      {
        feature: "Estimates, burndown and velocity",
        lictory: "yes",
        competitor: "yes",
      },
    ],
    differences: [
      {
        scene: "gate",
        title: "An approval names a version",
        body: "Engineering approves revision 12. When the text becomes revision 14, that approval needs another look. In Jira the description can change at any time.",
      },
      {
        scene: "talk",
        title: "Questions sit on the sentence",
        body: "A discussion attaches to the exact words and can keep the item from being ready until someone resolves it. Jira comments belong to the whole issue.",
      },
      {
        scene: "crew",
        title: "Agents build in the same place",
        body: "One agent or a crew takes the item and works on a machine you connect. The team watches live and reviews the pull request. Jira has agent features of its own: check where those run and which keys they hold.",
      },
    ],
    betterFit:
      "Keep Jira if you rely on workflow schemes, Marketplace apps, Jira Service Management, built-in time tracking or portfolio planning across many teams. Lictory is not built for those. You can still use only its Factory, and give agents their tasks there.",
    faqs: [
      {
        question: "Can we use Lictory and Jira together?",
        answer:
          "Not for the same planning: Lictory does not connect to Jira. You can plan in Jira and use only the Factory for coding agents.",
      },
      {
        question: "Can we import our Jira projects?",
        answer:
          "No. Lictory has no Jira importer. Teams start new work in Lictory and let the old tickets finish in Jira.",
      },
      {
        question: "Do product managers need to learn Git?",
        answer:
          "No. The review works like a pull request, but people see proposals, revisions, reviews and approvals.",
      },
    ],
    updated: "2026-12-28",
  },
  {
    slug: "linear",
    competitor: "Linear",
    title: "Lictory vs Linear: an agreed specification before the issue",
    description:
      "Lictory compared with Linear for specification review, approvals, readiness, delivery and coding agents, and when to use each.",
    headline: "Lictory vs Linear",
    summary:
      "A fast issue tracker, or one where people agree on the issue first.",
    intro:
      "Linear is a fast issue tracker. Lictory also gets people to agree on what the issue says, and runs the coding agents that build it.",
    choose: {
      lictory: [
        "Product, engineering and QA must agree on behavior before anyone builds.",
        "Coding agents work on machines you control.",
        "You want an open-source tool on your own server.",
      ],
      competitor: [
        "Your team mostly agrees on what to build and needs a fast tracker.",
        "Requirements are short and owned by engineers.",
        "You want it hosted for you.",
      ],
    },
    capabilities: [
      {
        feature: "Approvals bound to a specific revision",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Accept or reject suggested changes",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Specification revisions with diffs",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Readiness as evidence-based checks",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Threads anchored to text ranges",
        lictory: "yes",
        competitor: "partial",
      },
      {
        feature: "Coding agents on machines you connect, each with an owner",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Team chat with agents as members",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Open source",
        lictory: ["yes", "MIT"],
        competitor: "no",
      },
      {
        feature: "Run it on your own server",
        lictory: "yes",
        competitor: "no",
      },
      {
        feature: "Hosted for you by the vendor",
        lictory: "no",
        competitor: "yes",
      },
      {
        feature: "Boards, backlog and cycles",
        lictory: "yes",
        competitor: "yes",
      },
      {
        feature: "Estimates, burndown and velocity",
        lictory: "yes",
        competitor: "yes",
      },
    ],
    differences: [
      {
        scene: "gate",
        title: "Review comes before the work",
        body: "Product, engineering, QA or security review the specification, and each approves one revision. After a material change, those approvals need another look.",
      },
      {
        scene: "plan",
        title: "Ready is checked, not declared",
        body: "By default an item is ready when its specification is written, no blocking discussion is open and every required review approved the current revision. Each project can add its own checks.",
      },
      {
        scene: "crew",
        title: "Agents run on your machines",
        body: "One agent or a crew takes a ready item, with its owner’s permissions. The team watches live and reviews the pull request. Linear has agent features of its own: check where those run and which keys they hold.",
      },
    ],
    betterFit:
      "If your requirements are short, owned by engineers and rarely disputed, reviews and approvals may be more structure than you need. Linear is fast, built for the keyboard and hosted for you. Lictory needs a server that you run.",
    faqs: [
      {
        question: "Can we refine in Lictory and deliver in Linear?",
        answer:
          "No. Lictory runs delivery itself and does not connect to Linear. You can plan in Linear and use only Lictory’s Factory for coding agents.",
      },
      {
        question: "Is Lictory as simple as Linear?",
        answer:
          "That is the goal for delivery: strong defaults, few concepts, and nothing to configure before you start.",
      },
      {
        question: "Does Lictory replace product requirement documents?",
        answer:
          "Yes. The specification is the document, with its own revisions, discussions and approvals.",
      },
    ],
    updated: "2026-12-28",
  },
  {
    slug: "lictory-vs-plane",
    competitor: "Plane",
    product: "plane",
    title: "Lictory vs Plane: two open-source Jira alternatives compared",
    description:
      "Lictory and Plane are both open source and self-hosted. How they differ in license, editions, specification review, delivery and Jira import.",
    headline: "Lictory vs Plane",
    summary: "Two open-source tools: one broad, one narrower.",
    intro:
      "Both are open source and run on your server. Plane is a broad project tool. Lictory is narrower: agree on a specification, then have people and agents build it.",
    choose: {
      lictory: [
        "People must approve a specification before work starts.",
        "Coding agents do part of the work.",
        "You want every feature under MIT, with no paid tier.",
      ],
      competitor: [
        "You need Gantt timelines, time tracking, intake forms or dashboards.",
        "You want a hosted cloud, or to bring your Jira history.",
        "Paying for workflows, approvals and SSO is fine.",
      ],
    },
    capabilities: [
      {
        feature: "Approvals tied to a specification revision",
        lictory: "yes",
        competitor: ["undocumented", "Approvals are for work item states"],
      },
      {
        feature: "Reviewers accept or reject suggested wording",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Readiness checks that gate starting work",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Approval steps on workflow transitions",
        lictory: "no",
        competitor: ["yes", "Enterprise Grid"],
      },
      {
        feature: "Gantt or timeline view",
        lictory: "no",
        competitor: "yes",
      },
      {
        feature: "Time tracking",
        lictory: "no",
        competitor: ["yes", "From the Pro plan"],
      },
      {
        feature: "Import from Jira",
        lictory: "no",
        competitor: ["yes", "Plane Cloud and Commercial Edition"],
      },
      {
        feature: "Board, cycles and estimates",
        lictory: "yes",
        competitor: "yes",
      },
      {
        feature: "Pages",
        lictory: "yes",
        competitor: ["yes", "the Wiki from the Pro plan"],
      },
      {
        feature: "MCP server for AI agents",
        lictory: "yes",
        competitor: "yes",
      },
    ],
    documented: true,
    differences: [
      {
        scene: "gate",
        title: "Approve the text, not the status",
        body: "Plane documents approvals as steps between work item states. In Lictory people approve one revision of the specification, and a material change makes that approval stale.",
      },
      {
        scene: "crew",
        title: "Agents are part of the product",
        body: "Lictory runs one agent or a crew on machines you connect, and brings back a pull request. Plane documents an MCP server, so agents you run elsewhere can work with its items.",
      },
      {
        scene: "administer",
        title: "One edition",
        body: "Lictory has one edition, with reviews, OpenID Connect sign-in and audit history. Plane says its Commercial Edition adds workflows, approvals, SSO and audit trails to the open-source one.",
      },
    ],
    betterFit:
      "Choose Plane for general project management: timelines, time tracking, intake, dashboards, a hosted cloud or your Jira history. It also installs in more ways, including Kubernetes, Podman and one-click platforms. Lictory runs on one Linux server with Docker Compose.",
    faqs: [
      {
        question: "How do the licenses differ?",
        answer:
          "Plane’s Community Edition is AGPL-3.0: offering a modified version to users over a network has obligations. Lictory is MIT, which does not require you to publish your changes.",
      },
      {
        question: "Which is easier to self-host?",
        answer:
          "Both run with Docker Compose. Lictory adds one command for installation, checks, backups, upgrades and rollback. Plane supports more platforms.",
      },
      {
        question: "Can I import my Jira projects?",
        answer:
          "Into Plane, on its cloud and Commercial Edition. Lictory has no Jira importer: teams start new work there.",
      },
    ],
    updated: "2026-12-28",
  },
  {
    slug: "lictory-vs-openproject",
    competitor: "OpenProject",
    product: "openproject",
    title: "Lictory vs OpenProject: open-source project management compared",
    description:
      "Lictory and OpenProject are both open source and self-hosted. How they compare on license, document review, Gantt, time tracking, delivery and Jira import.",
    headline: "Lictory vs OpenProject",
    summary: "A full project management suite, or a tool for software teams.",
    intro:
      "OpenProject is a full project management suite. Lictory is for software teams: approve a specification, then have people and coding agents build it.",
    choose: {
      lictory: [
        "A software team must agree on the exact text before work starts.",
        "Coding agents do part of the work.",
        "You want delivery essentials and little to configure.",
      ],
      competitor: [
        "You plan schedules with Gantt charts.",
        "You track time, costs and budgets.",
        "Projects go beyond software, or need portfolios.",
      ],
    },
    capabilities: [
      {
        feature: "Versioned specification documents with diffs",
        lictory: "yes",
        competitor: ["no", "Track changes is on its roadmap"],
      },
      {
        feature: "Approvals tied to a document revision",
        lictory: "yes",
        competitor: ["undocumented", "Approval workflows are on its roadmap"],
      },
      {
        feature: "Readiness checks that gate starting work",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Gantt charts",
        lictory: "no",
        competitor: "yes",
      },
      {
        feature: "Time tracking, costs and budgets",
        lictory: ["no", "Budgets only for AI spend"],
        competitor: "yes",
      },
      {
        feature: "Portfolio management",
        lictory: "no",
        competitor: ["yes", "Enterprise plans"],
      },
      {
        feature: "Import from Jira",
        lictory: "no",
        competitor: ["partial", "Beta, Jira Data Center only"],
      },
      {
        feature: "Agile boards, backlog and sprints",
        lictory: "yes",
        competitor: "yes",
      },
      {
        feature: "Wiki",
        lictory: "yes",
        competitor: "yes",
      },
      {
        feature: "Configurable workflow statuses",
        lictory: "yes",
        competitor: "yes",
      },
    ],
    documented: true,
    differences: [
      {
        scene: "write",
        title: "Every change is a version",
        body: "In Lictory each change to a specification is a numbered revision you can compare. OpenProject’s documents can be edited together, but its documentation says they have no versions.",
      },
      {
        scene: "gate",
        title: "Reviews decide what is ready",
        body: "People approve one revision. A blocking discussion keeps it from being ready until someone resolves it. OpenProject lists approval workflows and inline comments on its roadmap.",
      },
      {
        scene: "crew",
        title: "Agents build the item",
        body: "One agent or a crew works on machines you connect, and a person reviews the pull request. We did not compare agents you connect to OpenProject through its API.",
      },
    ],
    betterFit:
      "Choose OpenProject for schedules, hours, costs, meetings or portfolios, and for projects outside software. Lictory has no Gantt charts, time tracking or capacity planning, and will not grow into them. OpenProject can also be hosted for you, in the EU.",
    faqs: [
      {
        question: "Which is better for requirements management?",
        answer:
          "For reviewing and approving software requirements, Lictory: revisions, discussions on the text and approvals bound to a revision.",
      },
      {
        question: "Are both free to self-host?",
        answer:
          "Yes. OpenProject’s Community edition (GPL-3.0) is free, and paid Enterprise plans add features. Lictory (MIT) has no paid edition.",
      },
      {
        question: "Can I migrate from Jira?",
        answer:
          "OpenProject has a beta migrator for Jira Data Center, not for Jira Cloud. Lictory has no Jira importer: teams start new work there.",
      },
    ],
    updated: "2026-12-28",
  },
  {
    slug: "lictory-vs-taiga",
    competitor: "Taiga",
    product: "taiga",
    title: "Lictory vs Taiga: open-source agile tools compared",
    description:
      "Lictory and Taiga are both open source and self-hosted agile tools. How they compare on license, Scrum and Kanban, requirements review and Jira import.",
    headline: "Lictory vs Taiga",
    summary:
      "Simple Scrum and Kanban, with or without specifications and agents.",
    intro:
      "Taiga is a simple Scrum and Kanban tool. Lictory has the same boards and sprints, and adds reviewed specifications and coding agents.",
    choose: {
      lictory: [
        "Product, engineering and QA must agree on the exact text of a story.",
        "Coding agents do part of the work.",
        "You want proof that a story is ready before it starts.",
      ],
      competitor: [
        "You want a proven, simple Scrum or Kanban tool.",
        "Requirements are settled by talking, not by review.",
        "You want a hosted plan at a flat price.",
      ],
    },
    capabilities: [
      {
        feature: "Specification revisions with diffs",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Approvals tied to a specification revision",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Readiness checks that gate starting work",
        lictory: "yes",
        competitor: "undocumented",
      },
      {
        feature: "Custom fields",
        lictory: "no",
        competitor: "yes",
      },
      {
        feature: "Import from Jira",
        lictory: "no",
        competitor: ["partial", "Jira releases up to 8.5"],
      },
      {
        feature: "Scrum backlog, sprints and burndown",
        lictory: "yes",
        competitor: "yes",
      },
      {
        feature: "Kanban board",
        lictory: "yes",
        competitor: ["yes", "with swimlanes and WIP limits"],
      },
      {
        feature: "Epics and subtasks",
        lictory: "yes",
        competitor: "yes",
      },
      {
        feature: "Wiki",
        lictory: "yes",
        competitor: "yes",
      },
    ],
    documented: true,
    differences: [
      {
        scene: "write",
        title: "The story is a reviewed text",
        body: "In Taiga a requirement is the description of a story, with comments and wiki pages. In Lictory it is a specification with revisions, and people discuss the exact sentence.",
      },
      {
        scene: "gate",
        title: "Ready is a check",
        body: "An item is ready when its specification is written, no blocking discussion is open and the required reviews approved the current revision.",
      },
      {
        scene: "crew",
        title: "Agents build the item",
        body: "One agent or a crew works on machines you connect, and a person reviews the pull request. We did not compare agents you connect to Taiga through its API.",
      },
    ],
    betterFit:
      "Choose Taiga if your team mostly agrees and wants a straightforward Scrum or Kanban board, needs custom fields, or prefers a hosted plan without a price per user.",
    faqs: [
      {
        question: "Is Taiga still maintained?",
        answer:
          "Taiga 6 is still updated in its public repositories, including security fixes. The successor once called Taiga Next continues as a separate project named Tenzu, run by a different team.",
      },
      {
        question: "What licenses do they use?",
        answer:
          "Taiga is MPL-2.0 and Lictory is MIT. Both are free to self-host.",
      },
      {
        question: "Can I bring my Jira issues?",
        answer:
          "Taiga imports from Jira up to release 8.5. Lictory has no Jira importer: teams start new work there.",
      },
    ],
    updated: "2026-12-28",
  },
];

export function comparison(slug: string) {
  return comparisons.find((item) => item.slug === slug);
}

/** The rows where the two differ, and the ones where both answer yes. */
export function capabilityRows(item: Comparison) {
  const shared = (row: CapabilityRow) =>
    capabilityCell(row.lictory).answer ===
    capabilityCell(row.competitor).answer;
  return {
    differences: item.capabilities.filter((row) => !shared(row)),
    shared: item.capabilities.filter(shared),
  };
}

/** The other products the comparison is about. */
export function competitorProfiles(item: Comparison): ProductProfile[] {
  if (!item.product) return [];
  return [
    findProduct(item.product),
    ...(item.alsoProducts ?? []).map(findProduct),
  ];
}

const factLabels = {
  licenseShort: "License",
  hostingShort: "Hosting",
  pricingShort: "Price",
} as const;

/** License, hosting and price of both, as rows of the comparison's table. */
export function factRows(item: Comparison) {
  const others = competitorProfiles(item);
  if (!others.length) return [];
  return (Object.keys(factLabels) as (keyof typeof factLabels)[]).map(
    (key) => ({
      label: factLabels[key],
      lictory: findProduct("lictory")[key],
      competitor: others.map((profile) => ({
        // Named only when the other side is several products.
        name: others.length > 1 ? profile.name : undefined,
        value: profile[key],
      })),
    }),
  );
}

/** What the table's answers rest on. */
export function capabilityNote(item: Comparison) {
  return item.documented
    ? `Checked against ${item.competitor}’s public documentation. “Not documented” means we could not find it there.`
    : "Built-in capabilities as we understand them. Add-ons may change the picture.";
}

/** The page that lists every comparison and roundup. */
export const compareIndexPath = "/compare";

/** When the facts about the other products were last checked: the oldest check. */
export function comparisonReviewed(item: Comparison) {
  return competitorProfiles(item)
    .map((profile) => profile.reviewed)
    .sort()[0];
}

export function comparisonPath(item: Comparison) {
  return `/compare/${item.slug}`;
}
