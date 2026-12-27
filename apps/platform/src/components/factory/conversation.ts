import type { SessionEntity } from "@lictory/core/factory/entities";

// A session and the sessions that continue it are one conversation with an
// agent. Reviews only read the work of another one: they are folded into it.
export type Conversation<S extends Pick<SessionEntity, "id"> = SessionEntity> =
  {
    // The first session's id.
    id: string;
    // Oldest first.
    sessions: S[];
    latest: S;
    reviews: S[];
  };

type Part = Pick<
  SessionEntity,
  "id" | "parentSessionId" | "readOnly" | "createdAt"
>;

const byTime = (a: Part, b: Part) => a.createdAt.localeCompare(b.createdAt);

export function conversationsOf<S extends Part>(
  sessions: readonly S[],
): Conversation<S>[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const rootOf = (session: S) => {
    let root = session;
    const seen = new Set([root.id]);
    for (;;) {
      const parent = root.parentSessionId
        ? byId.get(root.parentSessionId)
        : undefined;
      if (!parent || seen.has(parent.id)) return root.id;
      seen.add(parent.id);
      root = parent;
    }
  };
  const groups = new Map<string, S[]>();
  for (const session of [...sessions].sort(byTime)) {
    const root = rootOf(session);
    groups.set(root, [...(groups.get(root) ?? []), session]);
  }
  const all = [...groups].map(([id, parts]): Conversation<S> => ({
    id,
    sessions: parts,
    latest: parts.at(-1)!,
    reviews: [],
  }));
  const work = all.filter((c) => !c.sessions[0]!.readOnly);
  // Nothing but reviews (someone else's pull request): they stand alone.
  if (!work.length) return all.sort((a, b) => byTime(b.latest, a.latest));
  for (const review of all.filter((c) => c.sessions[0]!.readOnly)) {
    const reviewed =
      work.findLast((c) => byTime(c.sessions[0]!, review.sessions[0]!) <= 0) ??
      work[0]!;
    reviewed.reviews.push(...review.sessions);
  }
  for (const c of work) c.reviews.sort(byTime);
  return work.sort((a, b) => byTime(b.latest, a.latest));
}

export const inConversation = (
  conversation: Conversation<Part>,
  sessionId: string | null,
) =>
  [...conversation.sessions, ...conversation.reviews].some(
    (s) => s.id === sessionId,
  );
