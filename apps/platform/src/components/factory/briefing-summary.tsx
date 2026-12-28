import { useEffect, useState } from "react";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  AgentEntity,
  MemoryNote,
  SessionBriefingRecord,
} from "@lictory/core/factory/entities";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { tr, trc } from "@lictory/core/i18n/text";

// What a session's briefing carried, as its "What Forge was told" row
// records it: the role and home, the steering version, the exact Context
// entry versions and which memory notes (by id). The notes' text is read
// through listAgentMemory, so only the agent's owner and administrators
// see it; the event log, which every member reads, holds only their ids.

export function isBriefing(value: unknown): value is SessionBriefingRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    "steeringVersion" in value &&
    Array.isArray((value as { noteIds?: unknown }).noteIds) &&
    Array.isArray((value as { context?: unknown }).context)
  );
}

const notesText = (count: number) =>
  tr({ one: "{count} note", other: "{count} notes" }, { count });

// One line: "Developer · 2 Context entries · 4 notes". The opened row says
// which version of the steering it had.
export function briefingLine(briefing: SessionBriefingRecord) {
  return [
    briefing.role,
    briefing.context.length &&
      tr(
        { one: "{count} Context entry", other: "{count} Context entries" },
        { count: briefing.context.length },
      ),
    briefing.noteIds.length && notesText(briefing.noteIds.length),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function BriefingSummary({
  briefing,
  agent,
}: {
  briefing: SessionBriefingRecord;
  agent: AgentEntity | undefined;
  sessionId: string;
}) {
  const { organization, userId, isAdmin } = useWorkspace();
  const canReadMemory =
    Boolean(agent) && (agent!.ownerId === userId || isAdmin);
  const [notes, setNotes] = useState<MemoryNote[] | null>(null);
  const ids = briefing.noteIds.join(",");
  useEffect(() => {
    if (!canReadMemory || !agent || !ids) return;
    let live = true;
    callCapability<{ notes: MemoryNote[] }>("listAgentMemory", {
      organizationId: organization.id,
      agentId: agent.id,
      noteIds: ids.split(","),
    }).then(
      (result) => live && setNotes(result.notes),
      () => live && setNotes([]),
    );
    return () => {
      live = false;
    };
  }, [canReadMemory, organization.id, agent, ids]);
  const entries = briefing.context.map((c) => {
    const entry = {
      scope: c.scopeName,
      title: c.title,
      version: c.version,
    };
    return c.truncated
      ? tr("{scope}: {title} (v{version}, shortened)", entry)
      : `${entry.scope}: ${entry.title} (v${entry.version})`;
  });
  if (entries.length && briefing.contextOmitted)
    entries.push(
      tr(
        { one: "{count} left out", other: "{count} left out" },
        { count: briefing.contextOmitted },
      ),
    );
  const facts: [string, string][] = [
    ...(briefing.role
      ? ([[tr("Role"), briefing.role]] as [string, string][])
      : []),
    [
      trc("agent", "Home"),
      briefing.home.scope === "organization"
        ? tr("Organization")
        : briefing.home.name,
    ],
    [
      tr("Steering"),
      briefing.steeringVersion > 0
        ? tr("Version {version}", { version: briefing.steeringVersion })
        : trc("feminine", "None"),
    ],
    [tr("Context"), entries.join("; ") || tr("None")],
    [
      tr("Memory"),
      briefing.noteIds.length
        ? notesText(briefing.noteIds.length) +
          (briefing.notesOmitted
            ? ` (${tr(
                {
                  one: "{count} older left out",
                  other: "{count} older left out",
                },
                { count: briefing.notesOmitted },
              )})`
            : "")
        : trc("feminine", "None"),
    ],
  ];
  return (
    <div className="mb-2 space-y-2">
      <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {briefing.noteIds.length > 0 &&
        (canReadMemory ? (
          notes && (
            <ul className="space-y-1 rounded-lg bg-muted/60 p-2.5 text-xs leading-5 text-muted-foreground">
              {notes.map((note) => (
                <li key={note.id} className="break-words whitespace-pre-wrap">
                  {note.content}
                  {note.retiredAt && ` ${tr("(retired since)")}`}
                </li>
              ))}
            </ul>
          )
        ) : (
          <p className="text-xs text-muted-foreground">
            {tr(
              "Memory notes are private to the agent's owner and administrators.",
            )}
          </p>
        ))}
    </div>
  );
}
