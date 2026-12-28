// Plain-language descriptions of the assistant's tool calls, so the chat shows
// "Read PAY-142 Checkout retries" instead of a capability name and JSON. Pure:
// the caller supplies a lookup that resolves ids against the synced workspace.

import {
  changeLabel,
  fieldLabel,
  humanize,
  resultText,
  toolText,
} from "@lictory/platform/components/intelligence/chat/tool-text";
import { tr, trc, trServer } from "@lictory/core/i18n/text";
import { headlineText } from "@lictory/core/intelligence/insights";

export type ItemRef = {
  id?: string;
  key: string;
  title?: string;
  href?: string;
};

export type RefKind =
  | "project"
  | "member"
  | "status"
  | "type"
  | "team"
  | "iteration"
  | "discipline"
  | "label"
  | "milestone";

export type Lookup = {
  item(ref: { id?: string; key?: string }): ItemRef | undefined;
  name(kind: RefKind, id: string): string | undefined;
  // The address of a page of Lictory Spaces the person can read.
  pageHref?(pageId: string): string | undefined;
};

// A page version the assistant read or found: what it cites.
export type PageEvidence = {
  pageId: string;
  title: string;
  space: string | null;
  commitId: string | null;
  version: number | null;
  // Whether it was the published version when read.
  published: boolean | null;
  publishing: "direct" | "reviewed" | null;
  // Opens exactly that version (`?commit=`).
  href: string | null;
};

export type StepKind = "read" | "search" | "write";

export type Subject =
  | { kind: "item"; item: ItemRef }
  | { kind: "text"; text: string; quoted?: boolean };

export type Outcome = {
  // A one-line summary of what came back, e.g. "12 of 40 work items".
  summary: string | null;
  items: ItemRef[];
  pages?: PageEvidence[];
  error: string | null;
};

// `key` is the input's own name ("workItemId").
export type Field = { key: string; label: string; value: string };

export type Step = {
  kind: StepKind;
  // "Create work item": waiting for approval, declined or failed.
  action: string;
  running: string;
  done: string;
  subject: Subject | null;
  // What the call did in one English word ("Created"): it tells changes
  // apart, and `changeLabel` shows it.
  past: string;
  fields: Field[];
  // The same fields in full, for approvals: what a person authorizes is
  // never shortened.
  detail: Field[];
  outcome: Outcome;
};

const refFields: Record<string, RefKind | "item"> = {
  projectId: "project",
  assigneeId: "member",
  userId: "member",
  memberId: "member",
  reviewerId: "member",
  reviewerIds: "member",
  statusId: "status",
  typeId: "type",
  teamId: "team",
  iterationId: "iteration",
  disciplineId: "discipline",
  disciplineIds: "discipline",
  labelId: "label",
  labelIds: "label",
  milestoneId: "milestone",
  workItemId: "item",
  parentId: "item",
  fromId: "item",
  toId: "item",
};

const hidden = new Set([
  "organizationId",
  "mutationId",
  "protocol",
  "offset",
  "limit",
]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function clip(text: string, max = 140) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function itemLabel(item: ItemRef) {
  return item.title ? `${item.key} ${item.title}` : item.key;
}

function resolve(
  key: string,
  value: unknown,
  lookup: Lookup,
): string | undefined {
  const kind = refFields[key];
  if (!kind || value === null || value === undefined) return undefined;
  const one = (id: unknown) => {
    if (typeof id !== "string") return undefined;
    if (kind === "item") {
      const item = lookup.item({ id });
      return item ? itemLabel(item) : undefined;
    }
    return lookup.name(kind, id);
  };
  if (Array.isArray(value)) {
    const names = value.map(one);
    return names.every(Boolean) ? names.join(", ") : undefined;
  }
  return one(value);
}

function display(value: unknown, full = false): string {
  const fit = full ? (text: string) => text.trim() : clip;
  if (value === null) return tr("None");
  if (typeof value === "boolean") return value ? tr("Yes") : tr("No");
  if (typeof value === "string") return fit(value);
  if (typeof value === "number") return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v !== "object"))
    return value.length ? fit(value.join(", ")) : tr("None");
  return full ? JSON.stringify(value, null, 2) : clip(JSON.stringify(value));
}

// The parts of a tool input a person cares about, with ids replaced by names.
// Pagination, unset flags and ids that name nothing readable are left to the
// raw data view.
export function describeInput(
  input: unknown,
  lookup: Lookup,
  skip: string[] = [],
  full = false,
): Field[] {
  const fields = record(input);
  if (!fields) return [];
  // In full (an approval), clearing a value, turning something off and an
  // id that names nothing readable are all part of what would run.
  return Object.entries(fields)
    .filter(
      ([k, v]) =>
        v !== undefined &&
        (full || (v !== "" && v !== false)) &&
        !hidden.has(k) &&
        !skip.includes(k),
    )
    .flatMap(([k, v]): Field[] => {
      const value =
        resolve(k, v, lookup) ??
        (full && v === "" ? tr("(empty)") : display(v, full));
      if (uuid.test(value) && !full) return [];
      return [{ key: k, label: fieldLabel(k), value }];
    })
    .slice(0, full ? undefined : 8);
}

function asItem(value: unknown, lookup: Lookup): ItemRef | undefined {
  const r = record(value);
  if (!r || typeof r.key !== "string") return undefined;
  const id = typeof r.id === "string" ? r.id : undefined;
  const known = lookup.item({ id, key: r.key });
  return {
    id,
    key: r.key,
    title: typeof r.title === "string" ? r.title : known?.title,
    href: known?.href,
  };
}

const text = (value: unknown) => (typeof value === "string" ? value : null);
const versionUrl = (base: string | undefined, commitId: string | null) =>
  base ? (commitId ? `${base}?commit=${commitId}` : base) : null;

// A page in a search result (searchKnowledge, searchProductKnowledge) or the
// page getPage read, with the exact version it names.
function asPage(value: unknown, lookup: Lookup): PageEvidence | undefined {
  const r = record(value);
  if (!r) return undefined;
  // getPage: { page: { id, spaceName }, title, commitId, published }
  const read = record(r.page);
  if (read && typeof read.id === "string" && typeof r.commitId === "string")
    return {
      pageId: read.id,
      title: text(r.title) ?? tr("Page"),
      space: text(read.spaceName),
      commitId: r.commitId,
      version: typeof r.version === "number" ? r.version : null,
      published: typeof r.published === "boolean" ? r.published : null,
      publishing: null,
      href: versionUrl(lookup.pageHref?.(read.id), r.commitId),
    };
  if (r.kind !== "page" || typeof r.title !== "string") return undefined;
  const pageId = text(r.pageId) ?? text(r.id);
  if (!pageId) return undefined;
  const commitId = text(r.commitId);
  return {
    pageId,
    title: r.title,
    space: text(r.spaceName) ?? text(record(r.space)?.name),
    commitId,
    version: typeof r.version === "number" ? r.version : null,
    published: true,
    publishing:
      r.publishing === "direct" || r.publishing === "reviewed"
        ? r.publishing
        : null,
    href:
      text(r.versionHref) ??
      (text(r.href)?.includes("?commit=") ? text(r.href) : null) ??
      versionUrl(lookup.pageHref?.(pageId), commitId),
  };
}

// Tool results are `{ ok, result }` or `{ ok: false, error }` (see agentTools).
function outcomeOf(
  output: unknown,
  failure: string | undefined,
  lookup: Lookup,
): Outcome {
  if (failure) return { summary: null, items: [], error: trServer(failure) };
  const envelope = record(output);
  if (envelope?.ok === false) {
    const message = record(envelope.error)?.message as string | undefined;
    return {
      summary: null,
      items: [],
      error: message ? trServer(message) : tr("The action failed."),
    };
  }
  const result = record(envelope?.result);
  if (!result) return { summary: null, items: [], error: null };
  if (typeof result.headline === "string")
    return { summary: headlineText(result.headline), items: [], error: null };
  const single = asItem(result.item, lookup);
  if (single) return { summary: null, items: [single], error: null };
  const read = asPage(result, lookup);
  if (read) return { summary: null, items: [], pages: [read], error: null };
  for (const [key, value] of Object.entries(result)) {
    if (!Array.isArray(value)) continue;
    const pages = value.flatMap((v) => asPage(v, lookup) ?? []);
    const items = value.flatMap((v) =>
      record(v)?.kind === "page" ? [] : (asItem(v, lookup) ?? []),
    );
    const noun =
      items.length === value.length && items.length > 0
        ? "work items"
        : pages.length === value.length && pages.length > 0
          ? "pages"
          : humanize(key).toLowerCase();
    const total = typeof result.total === "number" ? result.total : null;
    return {
      summary: resultText(noun, value.length, total),
      items: items.slice(0, 5),
      pages: pages.slice(0, 5),
      error: null,
    };
  }
  return { summary: null, items: [], error: null };
}

function subjectOf(
  input: Record<string, unknown> | undefined,
  outcome: Outcome,
  output: unknown,
  lookup: Lookup,
): { subject: Subject | null; used: string[] } {
  const created = record(record(output)?.result)?.workItemId;
  const fromOutput =
    typeof created === "string" ? lookup.item({ id: created }) : undefined;
  if (outcome.items.length === 1 && !outcome.summary)
    return { subject: { kind: "item", item: outcome.items[0]! }, used: [] };
  if (typeof input?.key === "string") {
    const item = lookup.item({ key: input.key }) ?? { key: input.key };
    return { subject: { kind: "item", item }, used: ["key"] };
  }
  if (typeof input?.workItemId === "string") {
    const item = lookup.item({ id: input.workItemId });
    if (item) return { subject: { kind: "item", item }, used: ["workItemId"] };
  }
  if (fromOutput)
    return {
      subject: { kind: "item", item: fromOutput },
      used: input?.title ? ["title"] : [],
    };
  for (const key of ["query", "q"]) {
    const value = input?.[key];
    if (typeof value === "string" && value.trim())
      return {
        subject: { kind: "text", text: clip(value, 60), quoted: true },
        used: [key],
      };
  }
  for (const key of ["title", "name", "topic"]) {
    const value = input?.[key];
    if (typeof value === "string" && value.trim())
      return {
        subject: { kind: "text", text: clip(value, 60) },
        used: [key],
      };
  }
  if (typeof input?.projectId === "string") {
    const project = lookup.name("project", input.projectId);
    if (project)
      return { subject: { kind: "text", text: project }, used: ["projectId"] };
  }
  return { subject: null, used: [] };
}

export function describeStep(
  name: string,
  input: unknown,
  output: unknown,
  failure: string | undefined,
  lookup: Lookup,
): Step {
  const outcome = outcomeOf(output, failure, lookup);
  const fields = record(input);
  const { kind, action, running, done, past } = toolText(name, fields);
  const { subject, used } = subjectOf(fields, outcome, output, lookup);
  // An approval shows everything that would run: a field stays in it unless
  // the subject already shows its value whole.
  const shownWhole = used.filter((key) => {
    const value = fields?.[key];
    return typeof value !== "string" || clip(value, 60) === value;
  });
  return {
    kind,
    action,
    running,
    done,
    past,
    subject,
    fields: describeInput(input, lookup, used),
    detail: describeInput(input, lookup, shownWhole, true),
    outcome,
  };
}

export function subjectText(subject: Subject) {
  return subject.kind === "item"
    ? itemLabel(subject.item)
    : subject.quoted
      ? `“${subject.text}”`
      : subject.text;
}

// "5 steps · 2 changes · 1 failed".
export function stepCounts(steps: number, changes: number, failed: number) {
  return [
    steps > 0 &&
      tr({ one: "{count} step", other: "{count} steps" }, { count: steps }),
    changes > 0 &&
      tr(
        { one: "{count} change", other: "{count} changes" },
        { count: changes },
      ),
    failed > 0 &&
      trc(
        "steps",
        { one: "{count} failed", other: "{count} failed" },
        { count: failed },
      ),
  ]
    .filter(Boolean)
    .join(" · ");
}

// One line for a finished run of steps.
export function summarizeSteps(
  steps: { step: Pick<Step, "kind">; failed: boolean; declined: boolean }[],
) {
  const changes = steps.filter(
    (s) => s.step.kind === "write" && !s.failed && !s.declined,
  ).length;
  const failed = steps.filter((s) => s.failed).length;
  return stepCounts(steps.length, changes, failed);
}

// `verb` is the step's `past`.
export type Change = { verb: string; subject: Subject };

// What the assistant changed in one answer, newest verb per subject, so the
// person sees at a glance which items it touched.
export function changesOf(
  steps: { step: Step; failed: boolean; declined: boolean; done: boolean }[],
): Change[] {
  const changes = new Map<string, Change>();
  for (const { step, failed, declined, done } of steps) {
    if (step.kind !== "write" || failed || declined || !done || !step.subject)
      continue;
    const id =
      step.subject.kind === "item"
        ? `item:${step.subject.item.id ?? step.subject.item.key}`
        : `text:${step.subject.text}`;
    const previous = changes.get(id);
    changes.delete(id);
    changes.set(id, {
      verb: previous?.verb === "Created" ? "Created" : step.past,
      subject: step.subject,
    });
  }
  return [...changes.values()];
}

// "12 created · 3 updated", most frequent first, for answers that touched
// too many things to list inline.
export function summarizeChanges(changes: Change[]) {
  const counts = new Map<string, number>();
  for (const { verb } of changes) counts.set(verb, (counts.get(verb) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([verb, count]) =>
      trc("change", "{count} {verb}", {
        count,
        verb: changeLabel(verb).toLowerCase(),
      }),
    )
    .join(" · ");
}

// What an earlier step of the same answer read about an id: the recorded
// tool results are searched for an object with that id, so an approval can
// quote the discussion it acts on and show what it changes.
export type KnownEntity = {
  excerpt: string | null;
  status: string | null;
  blocking: boolean | null;
};

const excerptKeys = ["quote", "title", "body", "text", "excerpt", "name"];

function excerptOf(value: Record<string, unknown>): string | null {
  for (const key of excerptKeys) {
    const v = value[key];
    if (typeof v === "string" && v.trim()) return clip(v, 220);
  }
  const anchor = record(value.anchor);
  if (typeof anchor?.quote === "string") return clip(anchor.quote, 220);
  const first = Array.isArray(value.messages)
    ? record(value.messages[0])
    : undefined;
  return first ? excerptOf(first) : null;
}

export function findKnown(
  outputs: unknown[],
  id: string,
): KnownEntity | undefined {
  let budget = 5_000;
  const visit = (value: unknown): KnownEntity | undefined => {
    if (--budget < 0 || !value || typeof value !== "object") return undefined;
    if (Array.isArray(value)) {
      for (const v of value) {
        const hit = visit(v);
        if (hit) return hit;
      }
      return undefined;
    }
    const r = value as Record<string, unknown>;
    if (r.id === id)
      return {
        excerpt: excerptOf(r),
        status: typeof r.status === "string" ? r.status : null,
        blocking: typeof r.blocking === "boolean" ? r.blocking : null,
      };
    for (const v of Object.values(r)) {
      const hit = visit(v);
      if (hit) return hit;
    }
    return undefined;
  };
  for (const output of outputs) {
    const hit = visit(output);
    if (hit) return hit;
  }
  return undefined;
}
