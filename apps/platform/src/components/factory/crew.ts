import type { SessionMemberEntity as Member } from "@lictory/core/factory/entities";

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
  working: ["Working", "info"],
  waiting: ["Waiting", "attention"],
  failed: ["Failed", "danger"],
  stopped: ["Stopped", "neutral"],
  done: ["Done", "success"],
} as const;

export const crewSummary = (members: readonly Member[]) =>
  `${members.length} ${members.length === 1 ? "agent" : "agents"} · ${members.filter((m) => m.status === "working").length} working`;

export function askingAgent(detail: Record<string, unknown>) {
  const author = detail.agent;
  return author &&
    typeof author === "object" &&
    "name" in author &&
    typeof author.name === "string"
    ? author.name
    : undefined;
}
