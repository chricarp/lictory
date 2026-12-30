import { and, eq, inArray, sql } from "drizzle-orm";
import { reservedProjectKeys } from "@lictory/core/contracts/protocol";
import * as s from "@lictory/core/db/schema";
import { membersOnlyProjectsOfIds } from "@lictory/core/domain/named-ids";
import { projectReadable } from "@lictory/core/domain/project-access";
import type { Database } from "@lictory/core/domain/service";
import { sourceText } from "@lictory/core/i18n/text";
import {
  withheldAnswer,
  withheldPage,
  type ChatContext,
  type ChatMessage,
} from "@lictory/core/intelligence/chat/shared";
import { withoutProviderMetadata } from "@lictory/core/intelligence/chat/replay";

// A conversation outlives its person's place in a members-only project
// (docs/internals/project-access.md). Once the project is not theirs to read,
// what Litto read of it and every answer that could rest on it are withheld,
// from the model and from the person alike; their own words stay. The stored
// transcript is unchanged: with their place, the conversation comes back.
//
// An answer rests on a project when it read something of it, names it having
// known it, or comes after either. The last would condemn the conversation
// for good, so each answer records (`metadata.reader`) what it was written
// without: an answer written after the project was withheld is free of it.
const WITHHELD = {
  model: {
    result:
      "Withheld: this read something the person cannot read now. Do not use or repeat anything from it.",
    answer:
      "[An earlier answer drawn from something the person cannot read now; withheld. Do not repeat anything from it.]",
  },
  person: { answer: sourceText(withheldAnswer) },
} as const;
// What stands for the place a question was asked from. The same for one that
// never existed: the address is the client's claim, and answering it apart
// would confirm it.
const elsewhere: ChatContext = {
  page: { label: sourceText(withheldPage), path: "/" },
  project: null,
  item: null,
  selection: null,
  reviewRunId: null,
  document: null,
};

type Part = ChatMessage["parts"][number];
type ToolPart = {
  type: string;
  state?: string;
  input?: unknown;
  output?: unknown;
};
const isTool = (part: Part) =>
  part.type.startsWith("tool-") || part.type === "dynamic-tool";
const refusalOf = (output: unknown) => {
  const { ok, error } = (output ?? {}) as {
    ok?: unknown;
    error?: { category?: unknown };
  };
  return ok === false ? error : undefined;
};

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Every id in a value, under any key and as a key.
function idsOf(value: unknown, into = new Set<string>()) {
  if (typeof value === "string") {
    if (uuid.test(value)) into.add(value);
  } else if (Array.isArray(value)) for (const each of value) idsOf(each, into);
  else if (value && typeof value === "object")
    for (const [key, each] of Object.entries(value)) {
      idsOf(key, into);
      idsOf(each, into);
    }
  return into;
}
// Nothing was found, so nothing was read; and a refusal like that is all an
// outsider ever gets, whose conversation must not differ for having asked.
const idsOfTool = (part: Part) => {
  const { input, output } = part as ToolPart;
  return refusalOf(output)?.category === "not_found"
    ? new Set<string>()
    : idsOf([input, output]);
};

// /{org}/{project key or one of the application's own words}/…
const segmentsOf = (path: string) =>
  path
    .split(/[?#]/)[0]!
    .split("/")
    .filter(Boolean)
    .slice(1)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
const spaceIn = (segments: string[]) =>
  segments[0] === "spaces" ? segments[1] : undefined;
const contextsOf = (message: ChatMessage) =>
  message.role === "user"
    ? message.parts.flatMap((p) => (p.type === "data-context" ? [p.data] : []))
    : [];

// What an answer says: its text, and what its cards ask and list.
const wordsOf = (part: Part) => {
  if (part.type === "text" || part.type === "reasoning") return part.text;
  if (!isTool(part)) return "";
  const { input, output } = part as ToolPart;
  const words: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") words.push(value);
    else if (value && typeof value === "object")
      Object.values(value).forEach(walk);
  };
  walk([input, output]);
  return words.join("\n");
};
const mentions = (text: string, project: { name: string; key: string }) =>
  text.toLowerCase().includes(project.name.toLowerCase()) ||
  new RegExp(`\\b${project.key}\\b`, "i").test(text);

export async function withholdHiddenProjects(
  db: Database,
  actor: { organizationId: string; userId: string },
  messages: readonly ChatMessage[],
  audience: "model" | "person",
): Promise<{ messages: ChatMessage[]; without: string[] }> {
  const { organizationId, userId } = actor;
  const contexts = messages.flatMap(contextsOf);
  const paths = contexts.map((c) => segmentsOf(c.page.path));
  const named = new Set<string>();
  for (const message of messages)
    for (const part of message.parts)
      if (isTool(part)) for (const id of idsOfTool(part)) named.add(id);
  for (const id of idsOf([contexts, paths])) named.add(id);

  const hidden = new Map(
    (
      await membersOnlyProjectsOfIds(db, organizationId, [...named], userId)
    ).flatMap((n) => (n.hidden ? [[n.id, n.projectId] as const] : [])),
  );
  const projectReads = projectReadable(userId, organizationId, s.project.id);
  // Projects an answer knew of that are not the person's any more.
  const known = [
    ...new Set(messages.flatMap((m) => m.metadata?.reader?.knew ?? [])),
  ];
  const lost = known.length
    ? await db
        .select({ id: s.project.id, name: s.project.name, key: s.project.key })
        .from(s.project)
        .where(
          and(
            eq(s.project.organizationId, organizationId),
            inArray(s.project.id, known),
            sql`not ${projectReads}`,
          ),
        )
    : [];
  const places = await readablePlaces(db, actor, contexts, paths);

  const without = new Set<string>();
  const seen = new Set<string>();
  const saw = (projectId: string) => {
    seen.add(projectId);
    without.add(projectId);
  };
  const out = messages.map((message): ChatMessage => {
    if (message.role === "user") {
      let moved = false;
      const parts = message.parts.map((part): Part => {
        if (part.type !== "data-context") return part;
        const segments = segmentsOf(part.data.page.path);
        const ids = [...idsOf([part.data, segments])];
        const projects = [
          ...ids.flatMap((id) => hidden.get(id) ?? []),
          ...places.hiddenAt(segments),
        ];
        for (const projectId of projects) saw(projectId);
        if (!projects.length && places.has(part.data, segments)) return part;
        moved = true;
        return { ...part, data: elsewhere };
      });
      return moved ? { ...message, parts } : message;
    }
    const reader = message.metadata?.reader;
    const own = new Set<string>();
    for (const part of message.parts) {
      if (isTool(part))
        for (const id of idsOfTool(part)) {
          const projectId = hidden.get(id);
          if (projectId) own.add(projectId);
        }
      const said = lost.length ? wordsOf(part) : "";
      for (const project of lost)
        if (reader?.knew.includes(project.id) && mentions(said, project))
          own.add(project.id);
    }
    for (const projectId of own) saw(projectId);
    const rests =
      own.size > 0 || [...seen].some((id) => !reader?.without.includes(id));
    // An answer that has not begun says nothing yet.
    if (!rests || !message.parts.some((p) => p.type !== "step-start"))
      return message;
    if (audience === "person")
      return {
        ...message,
        parts: [{ type: "text", text: WITHHELD.person.answer }],
      };
    let said = false;
    return {
      ...message,
      parts: withoutProviderMetadata(message.parts).flatMap((part): Part[] => {
        if (isTool(part))
          return [
            {
              ...part,
              input: {},
              ...((part as ToolPart).state === "output-available"
                ? {
                    output: {
                      ok: false,
                      error: { message: WITHHELD.model.result },
                    },
                  }
                : {}),
              ...("errorText" in part
                ? { errorText: WITHHELD.model.result }
                : {}),
            } as Part,
          ];
        if (part.type !== "text" && part.type !== "reasoning") return [part];
        if (said) return [];
        said = true;
        return [{ type: "text", text: WITHHELD.model.answer }];
      }),
    };
  });
  return { messages: out, without: [...without] };
}

// Which of the places the questions were asked from the person can open now.
async function readablePlaces(
  db: Database,
  { organizationId, userId }: { organizationId: string; userId: string },
  contexts: ChatContext[],
  paths: string[][],
) {
  if (!contexts.length)
    return { hiddenAt: () => [] as string[], has: () => true };
  const itemIds = contexts.flatMap((c) => (c.item ? [c.item.id] : []));
  const slugs = paths.flatMap((path) => spaceIn(path) ?? []);
  const [projects, items, spaces] = await Promise.all([
    db
      .select({
        id: s.project.id,
        key: s.project.key,
        readable: sql<boolean>`${projectReadable(userId, organizationId, s.project.id)}`,
      })
      .from(s.project)
      .where(eq(s.project.organizationId, organizationId)),
    itemIds.length
      ? db
          .select({ id: s.workItem.id })
          .from(s.workItem)
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              inArray(s.workItem.id, itemIds),
              projectReadable(userId, organizationId, s.workItem.projectId),
            ),
          )
      : [],
    slugs.length
      ? db
          .select({
            slug: s.space.slug,
            projectId: s.space.projectId,
            level: s.spaceReader.level,
          })
          .from(s.space)
          .leftJoin(
            s.spaceReader,
            and(
              eq(s.spaceReader.organizationId, s.space.organizationId),
              eq(s.spaceReader.spaceId, s.space.id),
              eq(s.spaceReader.userId, userId),
            ),
          )
          .where(
            and(
              eq(s.space.organizationId, organizationId),
              inArray(s.space.slug, slugs),
            ),
          )
      : [],
  ]);
  const readableIds = new Set(
    projects.filter((p) => p.readable).map((p) => p.id),
  );
  const itemsRead = new Set(items.map((i) => i.id));
  const keyIn = ([first = "", second = ""]: string[]) =>
    first === "items"
      ? second.replace(/-\d+$/, "").toUpperCase()
      : reservedProjectKeys.has(first.toUpperCase())
        ? ""
        : first.toUpperCase();
  const spaceOf = (segments: string[]) =>
    spaces.find((space) => space.slug === spaceIn(segments));
  return {
    hiddenAt(segments: string[]) {
      const key = keyIn(segments);
      const project = projects.find((p) => p.key === key);
      const home = spaceOf(segments)?.projectId;
      return [
        ...(project && !project.readable ? [project.id] : []),
        ...(home && !readableIds.has(home) ? [home] : []),
      ];
    },
    has(context: ChatContext, segments: string[]) {
      if (context.project && !readableIds.has(context.project.id)) return false;
      if (context.item && !itemsRead.has(context.item.id)) return false;
      if (spaceIn(segments) && !spaceOf(segments)?.level) return false;
      const key = keyIn(segments);
      return (
        !key ||
        !!context.project ||
        !!context.item ||
        projects.some((p) => p.key === key && p.readable)
      );
    },
  };
}

// What an answer's next step is written with, beside its earlier ones.
export function readerOf(
  message: ChatMessage,
  knew: readonly string[],
  without: readonly string[],
): { knew: string[]; without: string[] } {
  const begun = message.parts.length > 0;
  const before = message.metadata?.reader;
  return {
    knew: [...new Set([...(before?.knew ?? []), ...knew])],
    without: begun
      ? without.filter((id) => before?.without.includes(id))
      : [...without],
  };
}
