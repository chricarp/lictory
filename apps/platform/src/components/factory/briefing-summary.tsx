import { useEffect, useState } from "react";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  AgentEntity,
  MemoryNote,
  SessionBriefingRecord,
} from "@lictory/core/factory/entities";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

// What a session's briefing carried, as its "Context received" event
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// One line: "Developer · steering v3 · 2 Context entries · 4 notes".
export function briefingLine(briefing: SessionBriefingRecord) {
  return [
    briefing.role,
    briefing.steeringVersion > 0 && `steering v${briefing.steeringVersion}`,
    briefing.context.length &&
      (briefing.context.length === 1
        ? "1 Context entry"
        : `${briefing.context.length} Context entries`),
    briefing.noteIds.length && plural(briefing.noteIds.length, "note"),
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
  const facts: [string, string][] = [
    ...(briefing.role ? ([["Role", briefing.role]] as [string, string][]) : []),
    [
      "Home",
      briefing.home.scope === "organization"
        ? "Organization"
        : briefing.home.name,
    ],
    [
      "Steering",
      briefing.steeringVersion > 0
        ? `Version ${briefing.steeringVersion}`
        : "None",
    ],
    [
      "Context",
      briefing.context.length
        ? briefing.context
            .map(
              (c) =>
                `${c.scopeName}: ${c.title} (v${c.version}${c.truncated ? ", shortened" : ""})`,
            )
            .join("; ") +
          (briefing.contextOmitted
            ? `; ${briefing.contextOmitted} left out`
            : "")
        : "None",
    ],
    [
      "Memory",
      briefing.noteIds.length
        ? `${plural(briefing.noteIds.length, "note")}${briefing.notesOmitted ? ` (${briefing.notesOmitted} older left out)` : ""}`
        : "None",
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
                  {note.retiredAt && " (retired since)"}
                </li>
              ))}
            </ul>
          )
        ) : (
          <p className="text-xs text-muted-foreground">
            Memory notes are private to the agent&apos;s owner and
            administrators.
          </p>
        ))}
    </div>
  );
}
