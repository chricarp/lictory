import type {
  Directory,
  Entity,
  EntityOf,
  Iteration,
  IterationReport,
  RefinementState,
  StatusCategory,
} from "@lictory/core/contracts/protocol";
import { iterationLabel } from "@lictory/core/contracts/protocol";
import {
  categoryOf as statusCategoryOf,
  deliveryIndex,
} from "@lictory/core/lib/work-items";
import { tr, trc, trServer } from "@lictory/core/i18n/text";

// Insights: figures about refinement, delivery and people computed from the
// workspace, never by the model. Lictory Intelligence asks for them with the
// `getInsights` capability and the chat renders them as cards; the model only
// comments on what came back, so every number shown is traceable to data.

export const insightTopics = ["refinement", "delivery", "people"] as const;
export type InsightTopic = (typeof insightTopics)[number];

export type Tone =
  "neutral" | "muted" | "primary" | "warning" | "success" | "danger";
export type Segment = { key: string; label: string; value: number; tone: Tone };
export type InsightItem = {
  id: string;
  key: string;
  title: string;
  reason: string;
  tone: Tone;
};

export type InsightCard =
  // One total split into parts: a hero number and a segmented bar.
  | {
      kind: "distribution";
      id: string;
      title: string;
      value: number;
      unit: string;
      caption: string;
      segments: Segment[];
    }
  // One stacked bar per row (people, teams).
  | {
      kind: "breakdown";
      id: string;
      title: string;
      caption: string;
      legend: Omit<Segment, "value">[];
      rows: {
        id: string;
        label: string;
        note: string | null;
        segments: Segment[];
      }[];
    }
  // Values over time (burndown, velocity), oldest first.
  | {
      kind: "trend";
      id: string;
      title: string;
      caption: string;
      unit: string;
      style: "line" | "bars";
      labels: string[];
      series: { key: string; label: string; tone: Tone; values: number[] }[];
    }
  // Items that need a person's attention, with the reason.
  | {
      kind: "attention";
      id: string;
      title: string;
      caption: string;
      items: InsightItem[];
      more: number;
    };

export type Insights = {
  topic: InsightTopic;
  scope: { projectName: string | null; teamName: string | null };
  headline: string;
  cards: InsightCard[];
};

// The figures are computed on the server, in English. The reader's language:
// labels and units carry the context "insights", everything else is a
// finished sentence.
export const insightLabel = (label: string) => trc("insights", label);
export const headlineText = (headline: string) =>
  headline.endsWith(".")
    ? `${headline.slice(0, -1).split("; ").map(trServer).join("; ")}.`
    : trServer(headline);
const sentence = (...clauses: (string | null)[]) =>
  `${clauses.filter(Boolean).join("; ")}.`;

type WorkItem = EntityOf<"workItem">;

const DAY = 86_400_000;
const STALE_DAYS = 14;
const ATTENTION_LIMIT = 6;
const PEOPLE_LIMIT = 10;

const refinementSegments = (): Record<
  RefinementState,
  Omit<Segment, "value">
> => ({
  draft: { key: "draft", label: trc("insights", "Draft"), tone: "neutral" },
  refinement: {
    key: "refinement",
    label: trc("insights", "Refinement"),
    tone: "warning",
  },
  in_review: {
    key: "in_review",
    label: trc("insights", "In review"),
    tone: "primary",
  },
  ready: { key: "ready", label: trc("insights", "Ready"), tone: "success" },
});
const categorySegments = (): Partial<
  Record<StatusCategory, Omit<Segment, "value">>
> => ({
  backlog: {
    key: "backlog",
    label: trc("insights", "Backlog"),
    tone: "neutral",
  },
  unstarted: {
    key: "unstarted",
    label: trc("insights", "To do"),
    tone: "muted",
  },
  started: {
    key: "started",
    label: trc("insights", "In progress"),
    tone: "primary",
  },
  done: { key: "done", label: trc("insights", "Done"), tone: "success" },
});

// One form each for one and for several: `trServer` knows no plurals.
const itemCount = (count: number) =>
  count === 1 ? tr("1 item") : tr("{count} items", { count });
const reviewCount = (count: number) =>
  count === 1 ? tr("1 review") : tr("{count} reviews", { count });

function tally<T>(
  values: T[],
  segments: Omit<Segment, "value">[],
  keyOf: (value: T) => string | null,
): Segment[] {
  return segments.map((s) => ({
    ...s,
    value: values.filter((v) => keyOf(v) === s.key).length,
  }));
}

export function computeInsights(input: {
  topic: InsightTopic;
  entities: Entity[];
  directory: Directory;
  projectId?: string;
  teamId?: string;
  now: Date;
  // The project's active iteration with its report, when there is one.
  iteration?: { iteration: Iteration; report: IterationReport } | null;
}): Insights {
  const { directory, projectId, teamId, now } = input;
  const projects = new Map(directory.projects.map((p) => [p.id, p]));
  const delivery = deliveryIndex(directory);
  const teams = directory.teams.filter(
    (t) => !t.archivedAt && (!projectId || t.projectId === projectId),
  );
  const items = input.entities.filter(
    (e): e is WorkItem =>
      e.type === "workItem" &&
      !e.archivedAt &&
      (!projectId || e.projectId === projectId) &&
      (!teamId || e.teamId === teamId),
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const categoryOf = (i: WorkItem) =>
    statusCategoryOf(delivery, i) ?? "backlog";
  const open = (i: WorkItem) =>
    categoryOf(i) !== "done" && categoryOf(i) !== "canceled";
  const keyOf = (i: WorkItem) =>
    `${projects.get(i.projectId)?.key ?? "?"}-${i.number}`;
  const idle = (i: WorkItem) =>
    Math.floor((now.getTime() - new Date(i.updatedAt).getTime()) / DAY);
  const attention = (
    id: string,
    title: string,
    caption: string,
    found: InsightItem[],
  ): InsightCard => ({
    kind: "attention",
    id,
    title,
    caption,
    items: found.slice(0, ATTENTION_LIMIT),
    more: Math.max(0, found.length - ATTENTION_LIMIT),
  });
  const ref = (i: WorkItem, reason: string, tone: Tone): InsightItem => ({
    id: i.id,
    key: keyOf(i),
    title: i.title,
    reason,
    tone,
  });
  const scope = {
    projectName: projectId ? (projects.get(projectId)?.name ?? null) : null,
    teamName: teamId
      ? (directory.teams.find((t) => t.id === teamId)?.name ?? null)
      : null,
  };
  const cards: InsightCard[] = [];

  if (input.topic === "refinement") {
    const specs = items.filter((i) => i.refinementState !== null && open(i));
    const states = tally(
      specs,
      Object.values(refinementSegments()),
      (i) => i.refinementState,
    );
    const ready = states.find((s) => s.key === "ready")!.value;
    cards.push({
      kind: "distribution",
      id: "refinement-state",
      title: tr("Refinement status"),
      value: ready,
      unit: trc("insights", "ready"),
      caption:
        specs.length === 1
          ? tr("of 1 open specification")
          : tr("of {count} open specifications", { count: specs.length }),
      segments: states,
    });
    const reviews = specs.flatMap((i) =>
      i.reviews.filter((r) => r.status !== "cancelled"),
    );
    if (reviews.length) {
      const segments: Segment[] = [
        {
          key: "approved",
          label: trc("insights", "Approved"),
          tone: "success",
          value: reviews.filter((r) => r.approved).length,
        },
        {
          key: "changes",
          label: trc("insights", "Changes requested"),
          tone: "danger",
          value: reviews.filter(
            (r) => !r.approved && r.status === "changes_requested",
          ).length,
        },
        {
          key: "waiting",
          label: trc("insights", "Waiting"),
          tone: "primary",
          value: reviews.filter(
            (r) => !r.approved && r.status !== "changes_requested",
          ).length,
        },
      ];
      cards.push({
        kind: "distribution",
        id: "reviews",
        title: tr("Reviews"),
        value: segments[0]!.value,
        unit: trc("insights", "approved"),
        caption:
          reviews.length === 1
            ? tr("of 1 review")
            : tr("of {count} reviews", { count: reviews.length }),
        segments,
      });
    }
    const checks = specs.reduce((n, i) => n + i.readinessTotal, 0);
    if (checks) {
      const passed = specs.reduce((n, i) => n + i.readinessPassed, 0);
      cards.push({
        kind: "distribution",
        id: "readiness",
        title: tr("Readiness checks"),
        value: passed,
        unit: trc("insights", "passing"),
        caption:
          checks === 1
            ? tr("of 1 check")
            : tr("of {count} checks", { count: checks }),
        segments: [
          {
            key: "passed",
            label: trc("insights", "Passing"),
            tone: "success",
            value: passed,
          },
          {
            key: "failing",
            label: trc("insights", "Not yet"),
            tone: "warning",
            value: checks - passed,
          },
        ],
      });
    }
    const found = [
      ...specs
        .filter((i) => i.blockingThreads > 0)
        .sort((a, b) => b.blockingThreads - a.blockingThreads)
        .map((i) =>
          ref(
            i,
            i.blockingThreads === 1
              ? tr("1 blocking discussion")
              : tr("{count} blocking discussions", {
                  count: i.blockingThreads,
                }),
            "danger",
          ),
        ),
      ...specs
        .filter(
          (i) =>
            i.blockingThreads === 0 &&
            i.refinementState !== "ready" &&
            idle(i) >= STALE_DAYS,
        )
        .sort((a, b) => idle(b) - idle(a))
        .map((i) =>
          ref(
            i,
            tr("No change in {count} days", { count: idle(i) }),
            "warning",
          ),
        ),
    ];
    if (found.length)
      cards.push(
        attention(
          "refinement-attention",
          tr("Needs attention"),
          tr(
            "Blocking discussions first, then specifications that stopped moving",
          ),
          found,
        ),
      );
    if (!teamId && teams.length > 1) {
      const rows = [
        ...teams.map((t) => ({ id: t.id, label: t.name })),
        { id: "none", label: tr("No team") },
      ]
        .map((row) => {
          const own = specs.filter((i) => (i.teamId ?? "none") === row.id);
          return {
            ...row,
            note: !own.length
              ? null
              : own.length === 1
                ? tr("1 spec")
                : tr("{count} specs", { count: own.length }),
            segments: tally(
              own,
              Object.values(refinementSegments()),
              (i) => i.refinementState,
            ),
          };
        })
        .filter((row) => row.note);
      if (rows.length > 1)
        cards.push({
          kind: "breakdown",
          id: "refinement-teams",
          title: tr("By team"),
          caption: tr("Open specifications by refinement state"),
          legend: Object.values(refinementSegments()),
          rows,
        });
    }
    const blocking = specs.filter((i) => i.blockingThreads > 0).length;
    return {
      topic: input.topic,
      scope,
      headline: specs.length
        ? sentence(
            specs.length === 1
              ? ready === 1
                ? tr("1 of 1 open specification is ready")
                : tr("0 of 1 open specification are ready")
              : ready === 1
                ? tr("1 of {count} open specifications is ready", {
                    count: specs.length,
                  })
                : tr("{ready} of {count} open specifications are ready", {
                    ready,
                    count: specs.length,
                  }),
            blocking === 0
              ? null
              : blocking === 1
                ? tr("1 has blocking discussions")
                : tr("{count} have blocking discussions", { count: blocking }),
          )
        : tr("There are no open specifications in this scope."),
      cards,
    };
  }

  if (input.topic === "delivery") {
    const active = items.filter((i) => categoryOf(i) !== "canceled");
    const segments = tally(
      active,
      Object.values(categorySegments()),
      categoryOf,
    );
    const count = (key: string) =>
      segments.find((s) => s.key === key)?.value ?? 0;
    cards.push({
      kind: "distribution",
      id: "delivery-status",
      title: tr("Work by status"),
      value: count("started"),
      unit: trc("insights", "in progress"),
      caption:
        active.length === 1
          ? tr("{done} done of 1 item", { done: count("done") })
          : tr("{done} done of {count} items", {
              done: count("done"),
              count: active.length,
            }),
      segments,
    });
    const it = input.iteration;
    if (it) {
      const { report } = it;
      // Teams that do not estimate still get a burndown, in items.
      const byPoints = report.series.some((p) => p.scope > 0);
      const scopeOf = (p: (typeof report.series)[number]) =>
        byPoints ? p.scope : p.scopeCount;
      const remainingOf = (p: (typeof report.series)[number]) =>
        byPoints ? p.remaining : p.remainingCount;
      const total = byPoints
        ? report.totals.final.points
        : report.totals.final.count;
      const done = byPoints
        ? report.totals.completed.points
        : report.totals.completed.count;
      // A burndown needs at least two days of history to say anything.
      if (
        new Set(report.series.map((p) => p.at.slice(0, 10))).size > 1 &&
        report.series.some((p) => scopeOf(p) > 0)
      )
        cards.push({
          kind: "trend",
          id: "burndown",
          title: `Burndown · ${iterationLabel(it.iteration, projects.get(it.iteration.projectId)?.iterationMode)}`,
          caption: byPoints
            ? total === 1
              ? tr("{done} of 1 point done", { done })
              : tr("{done} of {count} points done", { done, count: total })
            : total === 1
              ? tr("{done} of 1 item done", { done })
              : tr("{done} of {count} items done", { done, count: total }),
          unit: byPoints ? trc("insights", "points") : trc("insights", "items"),
          style: "line",
          labels: report.series.map((p) => p.at.slice(5, 10)),
          series: [
            {
              key: "scope",
              label: trc("insights", "Scope"),
              tone: "muted",
              values: report.series.map(scopeOf),
            },
            {
              key: "remaining",
              label: trc("insights", "Remaining"),
              tone: "primary",
              values: report.series.map(remainingOf),
            },
          ],
        });
      if (
        report.velocity.length > 1 &&
        report.velocity.some((v) => v.committed > 0 || v.completed > 0)
      )
        cards.push({
          kind: "trend",
          id: "velocity",
          title: tr("Velocity"),
          caption: tr("Last {count} completed sprints", {
            count: report.velocity.length,
          }),
          unit: trc("insights", "points"),
          style: "bars",
          labels: report.velocity.map((v) =>
            iterationLabel(
              v,
              projects.get(it.iteration.projectId)?.iterationMode,
            ),
          ),
          series: [
            {
              key: "committed",
              label: trc("insights", "Committed"),
              tone: "muted",
              values: report.velocity.map((v) => v.committed),
            },
            {
              key: "completed",
              label: trc("insights", "Completed"),
              tone: "success",
              values: report.velocity.map((v) => v.completed),
            },
          ],
        });
    }
    const blockers = new Map<string, WorkItem>();
    for (const e of input.entities)
      if (e.type === "relation" && e.kind === "blocks") {
        const from = byId.get(e.fromId);
        const to = byId.get(e.toId);
        if (from && to && open(from) && open(to)) blockers.set(to.id, from);
      }
    const found = [
      ...[...blockers].map(([id, by]) =>
        ref(
          byId.get(id)!,
          tr("Blocked by {key}", { key: keyOf(by) }),
          "danger",
        ),
      ),
      ...active
        .filter((i) => categoryOf(i) === "started" && !i.assigneeId)
        .map((i) => ref(i, tr("In progress without an assignee"), "warning")),
      ...active
        .filter(
          (i) =>
            categoryOf(i) === "started" &&
            i.assigneeId &&
            !blockers.has(i.id) &&
            idle(i) >= STALE_DAYS,
        )
        .sort((a, b) => idle(b) - idle(a))
        .map((i) =>
          ref(
            i,
            tr("In progress, no change in {count} days", { count: idle(i) }),
            "warning",
          ),
        ),
    ];
    if (found.length)
      cards.push(
        attention(
          "delivery-attention",
          tr("Needs attention"),
          tr("Blocked work, then work in progress nobody owns or moves"),
          found,
        ),
      );
    return {
      topic: input.topic,
      scope,
      headline: active.length
        ? sentence(
            tr("{started} in progress, {done} done and {waiting} not started", {
              started: count("started"),
              done: count("done"),
              waiting: count("backlog") + count("unstarted"),
            }),
            blockers.size === 0
              ? null
              : blockers.size === 1
                ? tr("1 item is blocked")
                : tr("{count} items are blocked", { count: blockers.size }),
          )
        : tr("There is no work in this scope."),
      cards,
    };
  }

  // People: open work per assignee, plus their share of pending reviews.
  const iterationId = input.iteration?.iteration.id;
  const members = new Map(directory.members.map((m) => [m.id, m.name]));
  const legend: Omit<Segment, "value">[] = [
    { key: "unstarted", label: trc("insights", "To do"), tone: "muted" },
    { key: "started", label: trc("insights", "In progress"), tone: "primary" },
    ...(iterationId
      ? [
          {
            key: "done",
            label: trc("insights", "Done this sprint"),
            tone: "success" as const,
          },
        ]
      : []),
  ];
  const counted = items.filter(
    (i) =>
      categoryOf(i) === "unstarted" ||
      categoryOf(i) === "started" ||
      (iterationId &&
        categoryOf(i) === "done" &&
        i.iterationId === iterationId),
  );
  const owners = [...new Set(counted.map((i) => i.assigneeId ?? "none"))];
  const rows = owners
    .map((owner) => {
      const own = counted.filter((i) => (i.assigneeId ?? "none") === owner);
      const points = own.reduce((n, i) => n + (i.estimate ?? 0), 0);
      return {
        id: owner,
        label:
          owner === "none"
            ? tr("Unassigned")
            : (members.get(owner) ?? tr("Former member")),
        note: [itemCount(own.length), points ? `${points} pts` : null]
          .filter(Boolean)
          .join(" · "),
        segments: tally(own, legend, categoryOf),
        total: own.length,
        points,
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, PEOPLE_LIMIT);
  if (rows.length)
    cards.push({
      kind: "breakdown",
      id: "workload",
      title: tr("Workload"),
      caption:
        owners.length > PEOPLE_LIMIT
          ? tr("Top {limit} of {count} by assigned items", {
              limit: PEOPLE_LIMIT,
              count: owners.length,
            })
          : tr("Assigned items by status"),
      legend,
      rows: rows.map(({ total: _total, points: _points, ...row }) => row),
    });
  const pending = items.flatMap((i) =>
    open(i)
      ? i.reviews.filter(
          (r) =>
            !r.approved &&
            (r.status === "requested" || r.status === "in_progress"),
        )
      : [],
  );
  const reviewers = new Map<string, number>();
  for (const r of pending)
    for (const who of r.assigneeIds)
      if (members.has(who)) reviewers.set(who, (reviewers.get(who) ?? 0) + 1);
  if (reviewers.size)
    cards.push({
      kind: "breakdown",
      id: "review-load",
      title: tr("Review requests"),
      caption: tr("Pending reviews assigned to each person"),
      legend: [
        { key: "pending", label: trc("insights", "Pending"), tone: "primary" },
      ],
      rows: [...reviewers]
        .sort((a, b) => b[1] - a[1])
        .slice(0, PEOPLE_LIMIT)
        .map(([who, n]) => ({
          id: who,
          label: members.get(who)!,
          note: reviewCount(n),
          segments: [
            {
              key: "pending",
              label: trc("insights", "Pending"),
              tone: "primary",
              value: n,
            },
          ],
        })),
    });
  const busiest = rows.find((r) => r.id !== "none");
  const assignees = owners.filter((o) => o !== "none").length;
  return {
    topic: input.topic,
    scope,
    headline: rows.length
      ? sentence(
          assignees === 1
            ? tr("1 person holds assigned work")
            : tr("{count} people hold assigned work", { count: assignees }),
          busiest ? busiestText(busiest) : null,
        )
      : tr("Nobody has open work in this scope."),
    cards,
  };
}

function busiestText(row: { label: string; total: number; points: number }) {
  const { label: name, total: count, points } = row;
  if (points)
    return count === 1
      ? tr("{name} has the most (1 item · {points} pts)", { name, points })
      : tr("{name} has the most ({count} items · {points} pts)", {
          name,
          count,
          points,
        });
  return count === 1
    ? tr("{name} has the most (1 item)", { name })
    : tr("{name} has the most ({count} items)", { name, count });
}
