import { useEffect, useState } from "react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { message } from "@lictory/platform/components/code/parts";
import type { PatchLine } from "@lictory/platform/lib/patch";
import { intlLocale, tr } from "@lictory/core/i18n/text";

// What a person says about lines of an agent's change, collected while they
// read it and sent back to the agent together (`sendBackTask`).

export type SentBackLine = {
  path: string;
  line: number;
  side: "old" | "new";
  quote: string;
};

export type LineComment = {
  id: string;
  path: string;
  // In the order of the diff.
  lines: SentBackLine[];
  text: string;
};

export type SendBackDraft = { note: string; comments: LineComment[] };

// What the server accepts in one go (`sendBackLimits`).
export const MAX_LINES = 10;
export const MAX_TEXT = 5_000;

// A line of the diff as it is quoted to the agent; headers have none.
export function sentBackLine(
  line: PatchLine,
  file: { path: string; previousPath: string | null },
): SentBackLine | null {
  const old = line.kind === "delete";
  const number = old ? line.old : line.new;
  if (line.kind === "hunk" || line.kind === "note" || number === undefined)
    return null;
  return {
    path: old ? (file.previousPath ?? file.path) : file.path,
    line: number,
    side: old ? "old" : "new",
    quote: line.text.slice(1),
  };
}

export const sameLine = (a: SentBackLine, b: SentBackLine) =>
  a.path === b.path &&
  a.line === b.line &&
  a.side === b.side &&
  a.quote === b.quote;

function ends(lines: readonly SentBackLine[]) {
  const first = lines[0]?.line ?? 0;
  const last = lines.at(-1)?.line ?? 0;
  return { from: Math.min(first, last), to: Math.max(first, last) };
}

// "line 12", "lines 12–14", as the agent reads them.
export function lineRange(lines: readonly SentBackLine[]) {
  if (!lines.length) return "";
  const { from, to } = ends(lines);
  return from === to ? `line ${from}` : `lines ${from}–${to}`;
}

// The same for the person who comments on them.
export function linesText(lines: readonly SentBackLine[]) {
  if (!lines.length) return "";
  const { from, to } = ends(lines);
  return from === to
    ? tr("line {line}", { line: from })
    : tr("lines {from}–{to}", { from, to });
}

// The draft as one instruction: the note, then each comment under the lines
// it is about. Every comment keeps at least its first line quoted.
export function sendBackInput({ note, comments }: SendBackDraft) {
  const words = [
    note.trim(),
    ...(comments.length === 1 && !note.trim()
      ? [comments[0]!.text.trim()]
      : comments.map(
          (c) => `- ${c.path}, ${lineRange(c.lines)}: ${c.text.trim()}`,
        )),
  ].filter(Boolean);
  let spare = MAX_LINES - comments.length;
  const lines = comments.flatMap((c) => {
    const written = c.lines.filter((l) => l.quote.trim());
    const quoted = written.length ? written : c.lines;
    const more = Math.max(0, Math.min(spare, quoted.length - 1));
    spare -= more;
    return quoted.slice(0, 1 + more);
  });
  return { text: words.join("\n"), lines: lines.slice(0, MAX_LINES) };
}

type Ran = Pick<SessionEntity, "status">;

// Why this person cannot send the change back now, or null: a running
// session listens to the person who started it and the agent's owner, a
// finished one is continued by whoever may start the agent, and one that
// stopped has nothing to continue (`sendBackTask`).
export function sendBackRefusal<S extends Ran>({
  sessions,
  agentName,
  mine,
  decider,
  canStart,
}: {
  // The conversation that wrote the change, oldest first.
  sessions: readonly S[];
  agentName: string;
  mine: (session: S) => boolean;
  decider: (session: S) => string;
  canStart: boolean;
}): string | null {
  const ended = (s: S) => s.status === "failed" || s.status === "canceled";
  const latest = sessions.findLast((s) => !ended(s));
  if (!latest)
    return sessions.length
      ? tr(
          "{agent} stopped before it was done. Retry it first, then send this back.",
          { agent: agentName },
        )
      : null;
  if (latest.status === "completed")
    return canStart
      ? null
      : tr("{agent} works only for its owner, who can send this back.", {
          agent: agentName,
        });
  return mine(latest)
    ? null
    : tr(
        "{agent} is on this now and listens to {person}. You can send it back once it is done.",
        { agent: agentName, person: decider(latest) },
      );
}

const empty: SendBackDraft = { note: "", comments: [] };
const keyOf = (pullRequestId: string) => `lictory:send-back:${pullRequestId}`;

function stored(pullRequestId: string): SendBackDraft {
  try {
    const text = sessionStorage.getItem(keyOf(pullRequestId));
    return text ? (JSON.parse(text) as SendBackDraft) : empty;
  } catch {
    return empty;
  }
}

export type SendBack = ReturnType<typeof useSendBack>;

// The draft survives a reload and a look at another tab, in this browser tab.
export function useSendBack(
  target: { pullRequestId: string; workItemId?: string },
  onSent: (session: SessionEntity) => void,
) {
  const { organization } = useWorkspace();
  const { pullRequestId, workItemId } = target;
  const [draft, setDraft] = useState(() => stored(pullRequestId));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  // One per draft, so sending it twice reaches the agent once.
  const [mutationId, setMutationId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if (draft.note || draft.comments.length)
      sessionStorage.setItem(keyOf(pullRequestId), JSON.stringify(draft));
    else sessionStorage.removeItem(keyOf(pullRequestId));
  }, [draft, pullRequestId]);
  const send = async (whole: SendBackDraft) => {
    const { text, lines } = sendBackInput(whole);
    if (pending || !text) return false;
    if (text.length > MAX_TEXT) {
      setError(
        tr("Keep it under {count} characters.", {
          count: MAX_TEXT.toLocaleString(intlLocale()),
        }),
      );
      return false;
    }
    setPending(true);
    setError(undefined);
    try {
      const { session } = await callCapability<{ session: SessionEntity }>(
        "sendBackTask",
        {
          organizationId: organization.id,
          pullRequestId,
          ...(workItemId ? { workItemId } : {}),
          text,
          lines,
          mutationId,
        },
      );
      setDraft(empty);
      setMutationId(crypto.randomUUID());
      onSent(session);
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setPending(false);
    }
  };
  return {
    ...draft,
    pending,
    error,
    // Room for one more comment.
    full: draft.comments.length >= MAX_LINES,
    setNote: (note: string) => setDraft((d) => ({ ...d, note })),
    save: (comment: LineComment) =>
      setDraft((d) => ({
        ...d,
        comments: [...d.comments.filter((c) => c.id !== comment.id), comment],
      })),
    remove: (id: string) =>
      setDraft((d) => ({
        ...d,
        comments: d.comments.filter((c) => c.id !== id),
      })),
    send: () => send(draft),
    sendWith: (comment: LineComment) =>
      send({
        ...draft,
        comments: [
          ...draft.comments.filter((c) => c.id !== comment.id),
          comment,
        ],
      }),
  };
}
