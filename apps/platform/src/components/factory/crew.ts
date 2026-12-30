import type { SessionMemberEntity as Member } from "@lictory/core/factory/entities";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

export const memberKey = (m: Member) => JSON.stringify([m.generation, m.id]);

// A child can arrive before its parent. Keep it visible, even with a broken link.
export function crewTree(members: readonly Member[]) {
  const ordered = [...members].sort(
    (a, b) =>
      b.generation - a.generation ||
      Number(b.kind === "lead") - Number(a.kind === "lead") ||
      a.startedAt.localeCompare(b.startedAt) ||
      a.id.localeCompare(b.id),
  );
  const rows: { member: Member; depth: number }[] = [];
  const seen = new Set<string>();
  const visit = (member: Member, depth: number) => {
    const key = memberKey(member);
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ member, depth });
    for (const child of ordered)
      if (
        child.generation === member.generation &&
        child.parentId === member.id
      )
        visit(child, depth + 1);
  };
  for (const m of ordered)
    if (
      !m.parentId ||
      !ordered.some((p) => p.generation === m.generation && p.id === m.parentId)
    )
      visit(m, 0);
  for (const m of ordered) visit(m, 0);
  return rows;
}

export function memberActions(
  member: Member,
  generation: number,
  steer: boolean,
) {
  const current = member.generation === generation && steer;
  return {
    recipient:
      current && member.canMessage && member.kind !== "subagent"
        ? member.id
        : null,
    stop: current && member.canStop,
  };
}

export const memberStates = {
  working: [msg("Working"), "info"],
  waiting: [msg("Waiting"), "attention"],
  failed: [msg("Failed"), "danger"],
  stopped: [msg("Stopped"), "neutral"],
  done: [msg("Done"), "success"],
} as const;

// A guest is called after what it does, in English because its agents and
// every reader share the name (`guestName` in
// packages/core/src/factory/machines/crew.ts).
const guestNames: Partial<Record<string, Message>> = {
  "Second solution": msg("Second solution"),
  "Third solution": msg("Third solution"),
  "Fourth solution": msg("Fourth solution"),
  "Fifth solution": msg("Fifth solution"),
  "Sixth solution": msg("Sixth solution"),
  "Seventh solution": msg("Seventh solution"),
  "Eighth solution": msg("Eighth solution"),
  "Ninth solution": msg("Ninth solution"),
  Reviewer: msg("Reviewer"),
  "Crew member": msg("Crew member"),
};
export function shownName(member: Pick<Member, "name" | "participantId">) {
  if (!member.participantId?.startsWith("guest-")) return member.name;
  const [, name = "", number = ""] = /^(.*?)( \d+)?$/.exec(member.name) ?? [];
  const known = guestNames[name];
  return known ? tr(known) + number : member.name;
}

export const crewSummary = (members: readonly Member[]) =>
  tr(
    {
      one: "{count} agent · {working} working",
      other: "{count} agents · {working} working",
    },
    {
      count: members.length,
      working: members.filter((m) => m.status === "working").length,
    },
  );

export function askingAgent(detail: Record<string, unknown>) {
  const author = detail.agent;
  return author &&
    typeof author === "object" &&
    "name" in author &&
    typeof author.name === "string"
    ? author.name
    : undefined;
}
