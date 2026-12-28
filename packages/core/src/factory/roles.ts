import {
  responsibilityTriggerSchema,
  type EventTrigger,
  type ResponsibilityTrigger,
  type ScheduleTrigger,
} from "@lictory/core/contracts/responsibilities";
import type { Part } from "@lictory/core/contracts/parts";
import { handleProblem } from "@lictory/core/lib/handles";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

// Roles you can hire (docs/internals/agents-at-work.md#roles-you-can-hire):
// a static catalog of the well-known jobs a small team gives its agents.
// A template is a starting point for the "New agent" form, copied once
// into what the person submits: nothing links an agent to the template it
// came from, so changing a template later changes no agent. The server
// records which template and version a hire started from, for the audit
// log only.
//
// Pure data, shared by the browser (it prefills the form) and the server
// (it validates the template id a hire names).

// A trigger as a template states it: a schedule has no time zone until the
// person hiring picks one (their browser's, by default); an event names no
// repository or channel until the form chooses them.
export type TemplateTrigger =
  Omit<ScheduleTrigger, "timezone"> | Pick<EventTrigger, "kind" | "event">;

export type RoleResponsibility = {
  // Stable within its template, for the form's keys.
  key: string;
  title: Message;
  task: string;
  trigger: TemplateTrigger;
  // "required": the task is about the channel it reports in (a scribe
  // summarizes the channel it posts to), so the form asks for one.
  report?: "required";
};

// What a role needs after hiring that the form cannot do for it: a
// connector an administrator adds (never one the template brings), or a
// place in a project's autonomy policy.
export type RoleNeed =
  | { kind: "connector"; what: Message }
  | { kind: "autonomy"; as: "implementer" | "reviewer" };

export type RoleTemplate = {
  id: string;
  version: number;
  // The role, as people read it beside the agent's name.
  title: Message;
  summary: Message;
  workplace: "runner" | "hosted";
  name: string;
  handle: string;
  avatar: string;
  description: Message;
  access: "read" | "write";
  steering: string;
  responsibilities: RoleResponsibility[];
  needs: RoleNeed[];
  // The part of Lictory the role's work is in, besides the Factory.
  part?: Part;
};

export const roleTemplates = [
  {
    id: "developer",
    version: 2,
    title: msg("Developer"),
    summary: msg("Implements ready work on a machine and opens pull requests."),
    workplace: "runner",
    name: "Forge",
    handle: "forge",
    avatar: "🛠️",
    description: msg("Implements ready work and opens pull requests"),
    access: "write",
    steering: [
      "Work only on the item you were given. Read it, and everything agreed for it, before you change code.",
      "Keep changes small and in the style of the code around them. Add tests for the behavior you change and run them before you commit.",
      "Open one pull request per item, linked to it, and say what you changed and how you verified it.",
      "When what was asked is unclear or contradicts the code, ask instead of guessing.",
      "Never merge your own pull request, force-push a shared branch, or change what was agreed.",
    ].join("\n\n"),
    // The autonomy policy's dispatcher hands developers ready work, so the
    // role needs no responsibility of its own.
    responsibilities: [],
    needs: [{ kind: "autonomy", as: "implementer" }],
  },
  {
    id: "reviewer",
    version: 2,
    title: msg("Reviewer"),
    summary: msg("Reviews pull requests against the item they deliver."),
    workplace: "runner",
    name: "Lens",
    handle: "lens",
    avatar: "🔍",
    description: msg("Reviews pull requests against what was agreed"),
    access: "write",
    steering: [
      "Review against what the linked item asks for first, code quality second.",
      "Check that the tests cover the acceptance criteria and the failure behavior. Run them.",
      "Comment on specific lines. Separate what blocks the merge from what is a suggestion.",
      "Approve only when you would ship it. Say what you did not check.",
      "Never push to the branch you review and never merge.",
    ].join("\n\n"),
    responsibilities: [
      {
        key: "review-pull-requests",
        title: msg("Review new pull requests"),
        task: "Review the pull request that was opened: read the linked item and everything agreed for it, run the tests, and record your review. If no item is linked, review the code alone and say so.",
        trigger: { kind: "event", event: "pull_request.opened" },
      },
    ],
    needs: [{ kind: "autonomy", as: "reviewer" }],
  },
  {
    id: "triager",
    version: 1,
    title: msg("Issue triager"),
    summary: msg(
      "Reads every new issue and says what it is and what is missing.",
    ),
    workplace: "hosted",
    name: "Sift",
    handle: "sift",
    avatar: "🗂️",
    description: msg("Triages new issues from the code host"),
    access: "write",
    steering: [
      "Say whether an issue is a bug, a request or a question, and how sure you are.",
      "Look for duplicates and related work items before anything else, and link them.",
      "For a bug, say what is missing to reproduce it: version, steps, expected and actual behavior.",
      "Import an issue as a work item only when it is clearly actionable and not already tracked.",
      "Never close an issue or set its priority; propose it and let a person decide.",
    ].join("\n\n"),
    responsibilities: [
      {
        key: "triage-issues",
        title: msg("Triage new issues"),
        task: "Triage the issue that was opened: classify it, find duplicates and related work items, and list what is missing to act on it.",
        trigger: { kind: "event", event: "issue.opened" },
      },
    ],
    needs: [],
  },
  {
    id: "planner",
    version: 1,
    title: msg("Planner"),
    summary: msg("Proposes a delivery breakdown when a scope is accepted."),
    workplace: "hosted",
    name: "Atlas",
    handle: "atlas",
    avatar: "🧭",
    description: msg("Proposes delivery breakdowns of accepted specifications"),
    access: "write",
    steering: [
      "Break an accepted specification into stories and tasks a person could finish in a few days each.",
      "Trace every item to the part of the specification it delivers. Name dependencies between items.",
      "Flag what the specification leaves undecided instead of deciding it.",
      "Propose; never merge a breakdown, accept scope or change the specification. People decide what becomes work.",
    ].join("\n\n"),
    responsibilities: [
      {
        key: "propose-breakdown",
        title: msg("Propose a breakdown"),
        task: "The item's delivery scope was accepted. Propose a breakdown into delivery items for people to review, with what each item delivers and its dependencies.",
        trigger: { kind: "event", event: "specification.approved" },
      },
    ],
    needs: [],
    part: "work",
  },
  {
    id: "on-call",
    version: 1,
    title: msg("On-call"),
    summary: msg("Finds why checks fail and what broke."),
    workplace: "hosted",
    name: "Beacon",
    handle: "beacon",
    avatar: "🚨",
    description: msg("Investigates failing checks and errors"),
    access: "write",
    steering: [
      "Find the cause before proposing a fix. Quote the failing check or error and the change that likely caused it.",
      "Say how sure you are and what would confirm it.",
      "Look for an existing work item before creating one, and link the failure to it.",
      "Never retry, revert or merge anything yourself.",
    ].join("\n\n"),
    responsibilities: [
      {
        key: "failing-checks",
        title: msg("Find why checks fail"),
        task: "Checks failed. Read the failing checks and the recent changes, say what broke and the smallest fix, and link or create the work item for it.",
        trigger: { kind: "event", event: "checks.failed" },
      },
    ],
    needs: [{ kind: "connector", what: msg("error tracking or metrics") }],
  },
  {
    id: "analyst",
    version: 1,
    title: msg("Analyst"),
    summary: msg("Reports what moved in the product's numbers every morning."),
    workplace: "hosted",
    name: "Ledger",
    handle: "ledger",
    avatar: "📈",
    description: msg("Reports on product analytics every morning"),
    access: "read",
    steering: [
      "Lead with what changed and by how much, against the previous period.",
      "Separate what the numbers show from what you think explains them.",
      "Say which numbers you could not read and why. Never estimate a number you could not read.",
      "Keep the report under ten lines. Link the dashboards you used.",
    ].join("\n\n"),
    responsibilities: [
      {
        key: "morning-report",
        title: msg("Morning analytics report"),
        task: "Summarize yesterday's product analytics: the numbers that moved against the week before, and what might explain them.",
        trigger: { kind: "schedule", cadence: "weekdays", at: "09:00" },
      },
    ],
    needs: [{ kind: "connector", what: msg("product analytics") }],
  },
  {
    id: "scribe",
    version: 1,
    title: msg("Scribe"),
    summary: msg(
      "Summarizes a channel's week and what should become a decision.",
    ),
    workplace: "hosted",
    name: "Quill",
    handle: "quill",
    avatar: "📝",
    description: msg("Summarizes the week in a channel"),
    access: "read",
    steering: [
      "Summarize what was decided, what is still open and who is waiting on whom. Link the messages.",
      "List conclusions that should become a decision or a discussion on a specification, with the message they came from.",
      "Never promote anything yourself; people promote.",
      "Leave out small talk. Keep it short enough to read in a minute.",
    ].join("\n\n"),
    responsibilities: [
      {
        key: "weekly-summary",
        title: msg("Weekly summary"),
        task: "Summarize this week in the channel you report to: what was decided, what is still open, and which conclusions should be promoted to a decision.",
        trigger: {
          kind: "schedule",
          cadence: "weekly",
          dayOfWeek: 5,
          at: "16:00",
        },
        report: "required",
      },
    ],
    needs: [],
    part: "work",
  },
] as const satisfies readonly RoleTemplate[];

export type RoleTemplateId = (typeof roleTemplates)[number]["id"];
export const roleTemplateIds = roleTemplates.map((t) => t.id) as [
  RoleTemplateId,
  ...RoleTemplateId[],
];

export function roleTemplate(id: string): RoleTemplate | undefined {
  return roleTemplates.find((t) => t.id === id);
}

// The trigger a template's responsibility gets, in the person's time zone.
export function templateTrigger(
  trigger: TemplateTrigger,
  timezone: string,
): ResponsibilityTrigger {
  return trigger.kind === "schedule"
    ? { ...trigger, timezone }
    : { kind: "event", event: trigger.event };
}

// Templates are short: a starting point people read before hiring, well
// inside what an agent's steering and a responsibility can hold.
export const TEMPLATE_LIMITS = {
  title: 60,
  summary: 80,
  description: 500,
  steering: 2_000,
  responsibilityTitle: 80,
  task: 1_000,
};

// What is wrong with the catalog, if anything: every trigger in the
// responsibility catalog and valid once a time zone is added, every handle
// valid and unique, every text within its limit.
export function roleTemplateProblems(
  templates: readonly RoleTemplate[] = roleTemplates,
) {
  const problems: string[] = [];
  const seen = { id: new Set<string>(), handle: new Set<string>() };
  for (const t of templates) {
    const at = (what: string) => problems.push(`${t.id}: ${what}`);
    if (seen.id.has(t.id)) at("duplicate id");
    seen.id.add(t.id);
    if (seen.handle.has(t.handle)) at(`duplicate handle ${t.handle}`);
    seen.handle.add(t.handle);
    const handle = handleProblem(t.handle);
    if (handle) at(`handle: ${handle}`);
    if (!Number.isInteger(t.version) || t.version < 1) at("version");
    for (const [field, value, limit] of [
      ["title", tr(t.title), TEMPLATE_LIMITS.title],
      ["summary", tr(t.summary), TEMPLATE_LIMITS.summary],
      ["description", tr(t.description), TEMPLATE_LIMITS.description],
      ["steering", t.steering, TEMPLATE_LIMITS.steering],
    ] as const) {
      const text = value.trim();
      if (!text) at(`${field} is empty`);
      if (text.length > limit) at(`${field} is over ${limit} characters`);
    }
    if (!t.name.trim() || t.name.length > 60) at("name");
    const keys = new Set<string>();
    for (const r of t.responsibilities) {
      if (keys.has(r.key)) at(`duplicate responsibility ${r.key}`);
      keys.add(r.key);
      if (
        !tr(r.title).trim() ||
        tr(r.title).length > TEMPLATE_LIMITS.responsibilityTitle
      )
        at(`${r.key}: title`);
      if (!r.task.trim() || r.task.length > TEMPLATE_LIMITS.task)
        at(`${r.key}: task`);
      const parsed = responsibilityTriggerSchema.safeParse(
        templateTrigger(r.trigger, "UTC"),
      );
      // A message listener needs a channel the person picks; no template
      // listens to every conversation.
      if (!parsed.success)
        at(`${r.key}: ${parsed.error.issues[0]?.message ?? "trigger"}`);
    }
    for (const need of t.needs)
      if (need.kind === "connector" && t.workplace !== "hosted")
        at("only agents that work in Lictory are given connectors");
  }
  return problems;
}
