// Where the person is, read from the workspace route, for the Litto
// dock: the label it sends as context and the suggestions it offers there.

import { msg, tr, type Message } from "@lictory/core/i18n/text";

export type PageKind =
  | "home"
  | "intelligence"
  | "inbox"
  | "settings"
  | "account"
  | "project"
  | "epics"
  | "items"
  | "item"
  | "board"
  | "backlog"
  | "iteration"
  | "team"
  | "reviews"
  | "view"
  | "project-settings"
  // Lictory Spaces.
  | "spaces"
  | "space"
  | "space-page"
  | "page-history"
  | "space-pull-requests"
  | "space-settings";

const labels: Record<PageKind, Message> = {
  home: msg("Home"),
  intelligence: msg("Litto"),
  inbox: msg("Inbox"),
  settings: msg("Organization settings"),
  account: msg("Account settings"),
  project: msg("Project"),
  epics: msg("All items"),
  items: msg("All items"),
  item: msg("Work item"),
  board: msg("Board"),
  backlog: msg("Backlog"),
  iteration: msg("Sprint"),
  team: msg("Team"),
  reviews: msg("Needs my review"),
  view: msg("Saved view"),
  "project-settings": msg("Project settings"),
  spaces: msg("Spaces"),
  space: msg("Space"),
  "space-page": msg("Page"),
  "page-history": msg("Page history"),
  "space-pull-requests": msg("Pull requests"),
  "space-settings": msg("Space settings"),
};

// /{org}/spaces[/{space}[/pages/{page}[/history] | /pull-requests | /settings]]
function spacesPageOf(
  space: string | undefined,
  section: string | undefined,
  pageId: string | undefined,
  rest: string | undefined,
): { kind: PageKind; space?: string; pageId?: string } {
  if (!space) return { kind: "spaces" };
  if (section === "pages" && pageId)
    return {
      kind: rest === "history" ? "page-history" : "space-page",
      space,
      pageId,
    };
  if (section === "pull-requests")
    return { kind: "space-pull-requests", space };
  if (section === "settings") return { kind: "space-settings", space };
  return { kind: "space", space };
}

// A malformed escape in the address (typed or pasted by hand) must not
// throw while rendering; the raw segment then names the space.
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function pageOf(
  pathname: string,
  work = true,
): {
  kind: PageKind;
  label: string;
  // Lictory Spaces: the space's slug and the page's id in the address.
  space?: string;
  pageId?: string;
} {
  // /{org}/{first}/{second}/{third}
  const [, first, second, third, fourth, fifth] = pathname
    .split("/")
    .filter(Boolean);
  if (first === "spaces") {
    const found = spacesPageOf(
      second && decodeSegment(second),
      third,
      fourth,
      fifth,
    );
    return { ...found, label: tr(labels[found.kind]) };
  }
  const kind = ((): PageKind => {
    switch (first) {
      case undefined:
        return "home";
      case "intelligence":
      case "inbox":
      case "settings":
      case "account":
        return first;
      case "notifications":
        return "inbox";
      case "items":
        return second ? "item" : "home";
    }
    switch (second) {
      case undefined:
        return "project";
      case "epics":
        return third ? "item" : "epics";
      case "items":
      case "stories":
        return third ? "item" : "items";
      case "board":
      case "backlog":
      case "reviews":
        return second;
      case "iterations":
        return "iteration";
      case "teams":
        return "team";
      case "proposals":
      case "refinement":
      case "views":
        return "view";
      case "settings":
        return "project-settings";
      default:
        return "project";
    }
  })();
  return {
    kind,
    label:
      !work && (kind === "items" || kind === "epics")
        ? tr("Tasks")
        : second === "proposals"
          ? tr("Proposals")
          : second === "refinement"
            ? tr("Refinement")
            : tr(labels[kind]),
  };
}

export type Suggestion = { label: string; prompt: string };

// Questions worth asking on each kind of page. The open item and a text
// selection have their own suggestions in the dock.
export function pageSuggestions(
  kind: PageKind,
  project: { key: string; name: string } | undefined,
): Suggestion[] {
  const key = project?.key;
  switch (kind) {
    case "spaces":
      return [
        {
          label: tr("What is documented where?"),
          prompt: tr(
            "Which spaces can I read, and what does each one document? Point me to the pages worth reading first.",
          ),
        },
      ];
    case "space":
    case "space-settings":
      return [
        {
          label: tr("Summarize this space"),
          prompt: tr(
            "Summarize what this space documents and which of its pages changed recently.",
          ),
        },
        {
          label: tr("What looks out of date?"),
          prompt: tr(
            "Which pages in this space disagree with the agreed specifications or delivered work they mention?",
          ),
        },
      ];
    case "space-pull-requests":
      return [
        {
          label: tr("What needs review?"),
          prompt: tr(
            "Which page pull requests in this space wait for review, what does each change, and what blocks them?",
          ),
        },
      ];
    case "page-history":
      return [
        {
          label: tr("What changed recently?"),
          prompt: tr(
            "What changed on this page in its recent versions, who changed it, and why?",
          ),
        },
        {
          label: tr("Summarize open proposals"),
          prompt: tr(
            "Summarize the open branches and pull requests of this page: what they change and what blocks them.",
          ),
        },
      ];
    case "inbox":
      return [
        {
          label: tr("What needs me first?"),
          prompt: tr(
            "Of what is in my inbox, what should I handle first, and why?",
          ),
        },
        {
          label: tr("What am I blocking?"),
          prompt: tr(
            "Which reviews or decisions am I blocking for other people?",
          ),
        },
      ];
    case "board":
      return [
        {
          label: tr("What is at risk?"),
          prompt: key
            ? tr(
                "What is at risk on this board in {project}: stalled, blocked or not-ready work in progress?",
                { project: key },
              )
            : tr(
                "What is at risk on this board: stalled, blocked or not-ready work in progress?",
              ),
        },
        {
          label: tr("Who is overloaded?"),
          prompt: key
            ? tr("Who has too much in progress in {project} right now?", {
                project: key,
              })
            : tr("Who has too much in progress right now?"),
        },
      ];
    case "backlog":
      return [
        {
          label: tr("Plan the next sprint"),
          prompt: key
            ? tr(
                "Help me plan the next sprint in {project}: which top-ranked items are ready, and which need refinement first?",
                { project: key },
              )
            : tr(
                "Help me plan the next sprint: which top-ranked items are ready, and which need refinement first?",
              ),
        },
        {
          label: tr("What is not ready?"),
          prompt: key
            ? tr(
                "Which of the top items in the backlog in {project} are not ready, and what is missing?",
                { project: key },
              )
            : tr(
                "Which of the top items in the backlog are not ready, and what is missing?",
              ),
        },
      ];
    case "iteration":
      return [
        {
          label: tr("Summarize this sprint"),
          prompt: tr(
            "Summarize this sprint: progress, risks and blocked items.",
          ),
        },
      ];
    case "team":
      return [
        {
          label: tr("How is this team doing?"),
          prompt: tr(
            "How is this team doing: progress, review load and blocked work?",
          ),
        },
      ];
    case "reviews":
      return [
        {
          label: tr("What should I review first?"),
          prompt: tr(
            "What should I review first, and what is blocking each of these?",
          ),
        },
      ];
    case "epics":
    case "items":
    case "view":
    case "project":
      return [
        {
          label: tr("What is not ready?"),
          prompt: key
            ? tr(
                "Which items in {project} are furthest from ready, and what is missing?",
                { project: key },
              )
            : tr("Which items are furthest from ready, and what is missing?"),
        },
        {
          label: tr("Find overlaps"),
          prompt: key
            ? tr("Are there duplicate or overlapping items in {project}?", {
                project: key,
              })
            : tr("Are there duplicate or overlapping items?"),
        },
      ];
    default:
      return [
        {
          label: tr("What needs my attention?"),
          prompt: tr("What needs my attention today, and why?"),
        },
        {
          label: tr("What is waiting on me?"),
          prompt: tr("What is waiting for my review, and what is blocking it?"),
        },
      ];
  }
}

// A page of Lictory Spaces: what it says, what to do with it, and how it
// compares with the agreed specifications of the work items it mentions.
export function spacePageSuggestions(page: {
  items: readonly { key: string }[];
}): Suggestion[] {
  return [
    {
      label: tr("Summarize this page"),
      prompt: tr(
        "Summarize this page: what it says, what it decides and what looks unclear or out of date.",
      ),
    },
    {
      label: tr("Draft proposals from this page"),
      prompt: tr(
        "Draft proposals from this page: read it and use it as source material, then let me choose which drafts to create.",
      ),
    },
    {
      label: tr("Which work items does this page mention?"),
      prompt: tr(
        "Which work items does this page mention, and where does each stand in refinement, readiness and delivery?",
      ),
    },
    ...page.items.slice(0, 2).map((item) => ({
      label: tr("Compare with {key}", { key: item.key }),
      prompt: tr(
        "Compare this page with the agreed specification of {key}: where do they disagree, and which one should change?",
        { key: item.key },
      ),
    })),
  ];
}

export const pageSelectionSuggestions = (): Suggestion[] => [
  {
    label: tr("What does this mean?"),
    prompt: tr(
      "What does this part of the page mean, in the context of the rest of the page?",
    ),
  },
  {
    label: tr("Does this match what was agreed?"),
    prompt: tr(
      "Does this part of the page match the agreed specifications and recorded decisions? Cite what you compared.",
    ),
  },
  {
    label: tr("Draft a proposal from this"),
    prompt: tr(
      "Draft a proposal from this part of the page: use it as the source, then let me decide whether to create it.",
    ),
  },
];
