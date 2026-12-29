import {
  product,
  type ProductId,
  type ProductProfile,
} from "@lictory/marketing/content/products";

// Alternatives and "best tools" pages: one table to decide with, then a few
// sentences on each product. Each page answers its own question:
// /alternatives/jira which tool fits, /self-hosted-jira-alternative what
// running one takes, /best-requirements-management-tools which kind of tool.
// Licensing, hosting and pricing come from the shared product profiles
// (content/products.ts) and their sources. Lictory is listed like the others,
// with its limitations stated just as plainly.

export type RoundupEntry = {
  product: ProductId;
  /** A few words for the table: who should look at it first. */
  bestFor: string;
  /** A few words for the table: what to weigh before choosing it. */
  limit: string;
  /** Markdown: what it is and who it is for, in two or three sentences. */
  summary: string;
  /** The heading it is listed under, when the page groups its tools. */
  group?: string;
};

/** Product facts the table can show, after "Best for" and "Watch out for". */
export const glanceColumns = {
  licenseShort: "License",
  hostingShort: "Hosting",
  pricingShort: "Price",
  selfHosting: "Installs with",
  jiraImport: "Jira import",
} as const satisfies Partial<Record<keyof ProductProfile, string>>;

export type GlanceColumn = keyof typeof glanceColumns;

export function glanceValue(profile: ProductProfile, column: GlanceColumn) {
  return profile[column] ?? "Not documented";
}

export type Roundup = {
  path:
    | "/alternatives/jira"
    | "/self-hosted-jira-alternative"
    | "/best-requirements-management-tools";
  /** Reported with the page's calls to action. */
  page: "alternatives" | "roundup";
  /** Document title and search result headline. */
  title: string;
  description: string;
  /** Visible page heading. */
  headline: string;
  /** The line under its name in the /compare index. */
  summary: string;
  intro: string;
  /** Facts in the table, chosen for the question the page answers. */
  columns: readonly GlanceColumn[];
  /** Dates that set the reader's schedule, shown before the table. */
  timeline?: {
    title: string;
    dates: ReadonlyArray<{ date: string; label: string; body: string }>;
  };
  entries: readonly RoundupEntry[];
  /** Markdown sections after the products, rendered in order. */
  sections: ReadonlyArray<{ id: string; title: string; body: string }>;
  /** At most three questions. */
  faqs: ReadonlyArray<{ question: string; answer: string }>;
  /** ISO date of the last material content change. */
  updated: string;
};

/** Said on every roundup, next to its table. */
export const roundupMethod =
  "We make Lictory, so we are not neutral. Facts about the other tools come from their own sites, listed under Sources. What we could not confirm there, we left out.";

export const roundups: readonly Roundup[] = [
  {
    path: "/alternatives/jira",
    page: "alternatives",
    title:
      "Open-source Jira alternatives: Lictory, Plane, OpenProject and Taiga",
    description:
      "Four open-source alternatives to Jira compared on license, price, hosting and Jira import, with who each one suits best.",
    headline: "Open-source Jira alternatives",
    summary: "Four tools by license, price and Jira import.",
    intro:
      "Four open-source tools can replace Jira for a software team. Pick by what your team misses today.",
    columns: ["licenseShort", "pricingShort", "jiraImport"],
    entries: [
      {
        product: "lictory",
        bestFor: "Agreeing on requirements, then letting agents build",
        limit: "No Gantt, time tracking or custom fields; no hosted cloud",
        summary:
          "The team reviews a specification like code and approves one exact revision. Then people or coding agents build it, on boards and sprints in the same app. It suits teams that lose time to unclear work, and teams that want agents under their control.",
      },
      {
        product: "plane",
        bestFor: "A modern, Jira-style tracker with a cloud option",
        limit: "Workflows, approvals and SSO are in paid editions",
        summary:
          "A broad project tool with cycles, modules, several layouts including Gantt, pages, intake and dashboards. It suits teams that want a full-featured, Jira-style tracker and an importer for their history.",
      },
      {
        product: "openproject",
        bestFor: "Schedules, hours, costs and portfolios",
        limit: "Enterprise plans have a minimum number of users",
        summary:
          "A long-established suite for classic, agile and hybrid projects: Gantt charts, agile boards, time and cost reporting, wikis and meetings. It suits organizations that plan more than software.",
      },
      {
        product: "taiga",
        bestFor: "Simple Scrum or Kanban",
        limit: "Its planned successor became a separate project, Tenzu",
        summary:
          "An agile tool with a Scrum backlog, sprints and burndown, a Kanban board with swimlanes and WIP limits, epics and a wiki. It suits teams that want a simple tool, self-hosted or on a flat-priced cloud plan.",
      },
    ],
    sections: [
      {
        id: "licenses",
        title: "What each license asks of you",
        body: `All four are free to run in their open-source edition. The licenses differ when you change the code. This is a summary, not legal advice.

| License | If you modify it |
| --- | --- |
| **MIT** (Lictory) | Keep the copyright notice. You need not publish your changes. |
| **MPL-2.0** (Taiga) | Share changes to its files when you distribute them. Your own separate files can stay private. |
| **GPL-3.0** (OpenProject) | Publish the source when you distribute a modified version. |
| **AGPL-3.0** (Plane Community Edition) | Offer the source also to users who reach your modified version over a network. |

Must it run on your own servers? See [self-hosted Jira alternatives](/self-hosted-jira-alternative): what each takes to run, and the end of Jira Data Center.`,
      },
    ],
    faqs: [
      {
        question: "What is the best open-source alternative to Jira?",
        answer:
          "For a broad tracker, Plane. For schedules, time and costs, OpenProject. For simple Scrum or Kanban, Taiga. For agreeing on requirements and running coding agents, Lictory.",
      },
      {
        question: "Which ones can import Jira projects?",
        answer:
          "Plane (its cloud and Commercial Edition), OpenProject (a beta for Jira Data Center) and Taiga (Jira up to 8.5). Lictory has no importer.",
      },
      {
        question: "Are they really free?",
        answer:
          "The open-source editions are free to self-host; you pay for the server. Plane and OpenProject sell editions with more features. Taiga sells hosting and support. Lictory has one edition and no paid tier.",
      },
    ],
    updated: "2026-12-28",
  },
  {
    path: "/self-hosted-jira-alternative",
    page: "alternatives",
    title: "Self-hosted Jira alternatives after Data Center end of life",
    description:
      "Jira Data Center reaches end of life in March 2029. What it takes to run Lictory, OpenProject, Plane or Taiga yourself, and what to check before you move.",
    headline: "Self-hosted Jira alternatives",
    summary: "What four tools take to run, before Data Center ends in 2029.",
    intro:
      "Jira Data Center ends on 28 March 2029. If your work has to stay on your own servers, these four open-source tools can take over. Here is what running each one takes.",
    columns: ["selfHosting", "jiraImport"],
    timeline: {
      title: "How long you have",
      dates: [
        {
          date: "2024-02-15",
          label: "15 February 2024",
          body: "Support for Jira Server ended.",
        },
        {
          date: "2026-03-30",
          label: "30 March 2026",
          body: "Data Center is no longer sold to new customers.",
        },
        {
          date: "2028-03-30",
          label: "30 March 2028",
          body: "Last day for existing customers to buy licenses or apps.",
        },
        {
          date: "2029-03-28",
          label: "28 March 2029",
          body: "End of life. Licenses expire and become read-only.",
        },
      ],
    },
    entries: [
      {
        product: "lictory",
        bestFor: "One server, one command, every feature free",
        limit: "One server only; OpenID Connect, no SAML or SCIM",
        summary:
          "The `lictory` command installs a verified release, checks the server, takes backups, upgrades and rolls back. PostgreSQL comes with it, or use your own. It suits teams without an operations department.",
      },
      {
        product: "openproject",
        bestFor: "Replacing Jira and planning tools together",
        limit: "The importer does not bring sprints or issue relations yet",
        summary:
          "Start with the free Community edition; a token turns on the Enterprise features in the same installation. Its Jira migrator is documented for Data Center 10.x and 11.x. It suits organizations that also need Gantt charts, hours and costs.",
      },
      {
        product: "plane",
        bestFor: "Kubernetes and air-gapped networks",
        limit: "Import, workflows, approvals and SSO need the paid edition",
        summary:
          "It also runs on one-click platforms such as Coolify and Portainer. Plane lists air-gapped deployment among the additions of its Commercial Edition. It suits teams that plan to buy that edition.",
      },
      {
        product: "taiga",
        bestFor: "A lightweight Scrum or Kanban tool",
        limit: "Cannot import from Jira 8.6 or later",
        summary:
          "It installs from its taiga-docker repository; use the stable branch for production. Paid support with a service-level agreement exists for on-premises installations. It suits small agile teams.",
      },
    ],
    sections: [
      {
        id: "running-lictory",
        title: "What Lictory needs",
        body: `| Part | What it needs |
| --- | --- |
| **Server** | Linux on amd64 or arm64, with Docker Engine 25 and Compose 2.24 or later |
| **Memory** | 2 GB; 4 GB recommended |
| **Disk** | 10 GB free; 20 GB recommended, plus your data |
| **Network** | A host name, and ports 80 and 443 or your own reverse proxy |
| **For coding agents** | Another computer with Docker: 2 cores, 4 GB of memory and 20 GB of disk for each task at a time |

Data leaves the server only for the services you connect: a model provider, your code host and email. The [installation guide](https://docs.lictory.com/self-hosting/install) has the commands.`,
      },
      {
        id: "checklist",
        title: "Check before you move",
        body: `- [ ] **Sign-in.** Which protocols do you need: OpenID Connect, SAML, LDAP, SCIM?
- [ ] **Edition.** Which features you use are in the free edition?
- [ ] **Import.** Does it support your Jira version, with attachments, history and relations? Try it on a copy.
- [ ] **Operations.** Who upgrades, who watches it, and has a backup been restored once?
- [ ] **Workflow.** Which statuses, fields and rules do you still use? Leave the rest behind.

Without an importer you can still move slowly: start new work in the new tool and let the old tickets finish in Jira.`,
      },
    ],
    faqs: [
      {
        question: "Will there be a self-hosted Jira after 2029?",
        answer:
          "Atlassian’s announced path is Jira Cloud. It says it may offer extended maintenance by exception after 28 March 2029.",
      },
      {
        question: "Which tools import from Jira Data Center?",
        answer:
          "OpenProject (beta, 10.x and 11.x), Plane (Commercial Edition) and Taiga (Jira up to 8.5). Lictory has no importer.",
      },
      {
        question: "Does Lictory need Kubernetes?",
        answer: "No. It runs on one Linux server with Docker Compose.",
      },
    ],
    updated: "2026-12-28",
  },
  {
    path: "/best-requirements-management-tools",
    page: "roundup",
    title: "Best requirements management tools in 2026, compared honestly",
    description:
      "Nine requirements management tools compared on who they suit, license, hosting and price: Lictory, Jama Connect, IBM DOORS Next, Polarion, ReqView and more.",
    headline: "Best requirements management tools",
    summary: "Nine tools, and who each one is for.",
    intro:
      "A medical device maker needs signatures for an audit. A software team needs people to agree before the sprint. No tool is best at both, so start with the kind of work you do.",
    columns: ["licenseShort", "hostingShort", "pricingShort"],
    entries: [
      {
        product: "lictory",
        group: "Software teams",
        bestFor: "Product, engineering and QA agreeing before work starts",
        limit: "No electronic signatures, ReqIF or compliance templates",
        summary:
          "Requirements are reviewed like code: revisions, discussions on the exact text and approvals that name a revision. Approved work goes to people or coding agents in the same app. It cannot import existing requirements yet.",
      },
      {
        product: "confluence",
        group: "Software teams",
        bestFor: "Teams on Atlassian Cloud whose requirements are pages",
        limit: "A page, not a review: no approvals tied to a version",
        summary:
          "Requirements are pages linked to Jira issues. Atlassian’s template covers objectives, success metrics, user stories, open questions and what is out of scope.",
      },
      {
        product: "jama",
        group: "Regulated and systems engineering",
        bestFor: "Regulated products that need traceability and signatures",
        limit: "More process than an unregulated team needs",
        summary:
          "A platform for industries such as aerospace, automotive and medical technology, with traceability, baselines and signed reviews. Jama names ISO 26262, DO-178C and FDA 21 CFR Part 11.",
      },
      {
        product: "doors",
        group: "Regulated and systems engineering",
        bestFor: "Large programs where DOORS is already the standard",
        limit: "Fits best with the rest of IBM’s suite",
        summary:
          "For complex, high-compliance systems engineering, with traceability, signed baselines and ReqIF import and export. IBM names ASPICE, ISO 26262 and DO-178C.",
      },
      {
        product: "polarion",
        group: "Regulated and systems engineering",
        bestFor: "Requirements, tests and lifecycle in one platform",
        limit: "On-premises and cloud are two products to choose between",
        summary:
          "Workflows, an audit trail, electronic signatures on documents and built-in ReqIF exchange. Siemens positions it for large, compliance-heavy development.",
      },
      {
        product: "modern-requirements",
        group: "Regulated and systems engineering",
        bestFor: "Teams that already work in Azure DevOps",
        limit: "Useful only with Azure DevOps",
        summary:
          "Adds authoring, traceability matrices, baselines and reviews to Azure DevOps. Approvals ask for the password again, which the vendor says satisfies FDA 21 CFR Part 11.",
      },
      {
        product: "reqview",
        group: "Requirements as documents and files",
        bestFor: "Small engineering teams that want structured documents",
        limit: "We could not confirm its approval features",
        summary:
          "A desktop and web app with traceability and document templates such as ISO/IEC/IEEE 29148. Documents can be versioned in Git, and the price is published.",
      },
      {
        product: "doorstop",
        group: "Requirements as documents and files",
        bestFor: "Engineers who review requirements with their code",
        limit: "Command line, Git and YAML only",
        summary:
          "Each requirement is a YAML file in your repository. It checks links between documents and flags changes nobody has reviewed.",
      },
      {
        product: "strictdoc",
        group: "Requirements as documents and files",
        bestFor: "Open, text-based requirements with ReqIF",
        limit: "Its web editor is still a work in progress",
        summary:
          "Requirements live in `.sdoc` text files. It exports to HTML, PDF, ReqIF and Excel, and has templates for DO-178C and ECSS-E-ST-40C.",
      },
    ],
    sections: [
      {
        id: "choose",
        title: "How to choose",
        body: `| If this is true | Start with |
| --- | --- |
| Auditors expect traceability, baselines and signatures | Jama Connect, IBM DOORS Next or Polarion |
| You plan and build in Azure DevOps | Modern Requirements4DevOps |
| Work starts on requirements nobody fully agreed to | Lictory |
| Only engineers write requirements, and they live in Git | Doorstop or StrictDoc |
| You want structured documents at a published price | ReqView |`,
      },
    ],
    faqs: [
      {
        question: "Which requirements management tools are open source?",
        answer:
          "Here: Lictory (MIT), Doorstop (LGPL-3.0) and StrictDoc (Apache-2.0). The others are commercial.",
      },
      {
        question: "Which tools support electronic signatures?",
        answer:
          "Jama Connect, IBM DOORS Next and Polarion document them. Modern Requirements4DevOps asks for the password again on approval. Lictory does not offer them.",
      },
      {
        question: "Is Jira a requirements management tool?",
        answer:
          "Jira tracks work items. Teams often keep the requirements in Confluence pages or issue descriptions, or add a dedicated tool.",
      },
    ],
    updated: "2026-12-28",
  },
];

export function roundup(path: string) {
  return roundups.find((item) => item.path === path);
}

/** Roundups served by the /alternatives/[slug] route, by slug. */
export function alternativesSlug(item: Roundup) {
  return item.path.startsWith("/alternatives/")
    ? item.path.slice("/alternatives/".length)
    : undefined;
}

export function roundupProducts(item: Roundup): ProductProfile[] {
  return item.entries.map((entry) => product(entry.product));
}

/** The entries under their group's heading, or all of them without one. */
export function roundupGroups(item: Roundup) {
  const groups = new Map<string | undefined, RoundupEntry[]>();
  for (const entry of item.entries)
    groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry]);
  return [...groups].map(([name, entries]) => ({ name, entries }));
}

/**
 * The oldest check of any listed product's facts: the page is only as current
 * as its least recently reviewed entry.
 */
export function roundupReviewed(item: Roundup) {
  return roundupProducts(item)
    .map((profile) => profile.reviewed)
    .sort()[0];
}
