import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  callCapability,
  CapabilityRequestError,
} from "@lictory/core/capabilities/client";
import type { SessionEntity } from "@lictory/core/factory/entities";
import type { memberChange } from "@lictory/core/factory/machines/candidates";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { StatusChip } from "@lictory/ui/status-chip";
import { toast } from "@lictory/ui/toast";
import { splitDiff } from "@lictory/platform/lib/patch";
import { PatchView } from "@lictory/platform/components/code/patch-view";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useModelLabel } from "./agent-model";
import { shownName } from "./crew";
import { Elapsed } from "./crew-rail";
import { useFactory, useMembers } from "./store";
import { useSessionControls } from "./session-panel";
import { errorText, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

type Solution = Awaited<ReturnType<typeof memberChange>>;

function price(value: number | null) {
  if (value === null) return tr("Price unknown");
  if (value > 0 && value < 10000) return "< $0.01";
  return `$${(value / 1_000_000).toFixed(2)}`;
}

function Checks({ checks }: { checks: Solution["checks"] }) {
  if (!checks.length) return <span>{tr("No checks")}</span>;
  const passed = checks.filter((c) => c.exitCode === 0).length;
  return (
    <span
      className={
        passed === checks.length
          ? "text-success"
          : checks.some((c) => c.exitCode !== null && c.exitCode !== 0)
            ? "text-destructive"
            : "text-warning"
      }
    >
      {tr("{passed}/{count} passed", { passed, count: checks.length })}
    </span>
  );
}

// A guest is already called "Second solution".
const isSolution = (name: string) => /solution$/i.test(name);
const solutionOf = (member: Solution["member"]) =>
  isSolution(member.name)
    ? shownName(member)
    : tr("{name}’s solution", { name: shownName(member) });

function Detail({
  change,
  choose,
}: {
  change: Solution;
  choose?: (c: Solution) => void;
}) {
  const patches = splitDiff(change.patch ?? "");
  return (
    <div className="space-y-2 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 text-[13px]">
          <strong className="font-semibold">{solutionOf(change.member)}</strong>{" "}
          <span className="text-muted-foreground">
            {tr("It is not in this task’s change.")}
          </span>
        </span>
        {choose && (
          <Button size="sm" onClick={() => choose(change)}>
            {tr("Use this one")}
          </Button>
        )}
      </div>
      {change.checks.map((check, i) => (
        <div key={i} className="flex items-start gap-2 text-xs">
          <StatusChip
            tone={
              check.exitCode === null
                ? "neutral"
                : check.exitCode === 0
                  ? "success"
                  : "danger"
            }
          >
            {check.exitCode === null
              ? tr("Running")
              : check.exitCode === 0
                ? tr("Passed")
                : tr("Failed")}
          </StatusChip>
          <code className="min-w-0 [overflow-wrap:anywhere]">
            {check.command}
          </code>
        </div>
      ))}
      {change.files.map((f) => {
        const patch = f.patch ?? patches.get(f.path)?.hunks;
        return (
          <div key={f.path} className="overflow-hidden rounded-xl border">
            <div className="flex items-center gap-2 bg-muted/40 px-3 py-2 text-xs">
              <span className="mr-auto min-w-0 font-mono [overflow-wrap:anywhere]">
                {f.path}
              </span>
              <span className="text-success">+{f.additions}</span>
              <span className="text-destructive">−{f.deletions}</span>
            </div>
            {patch ? (
              <PatchView
                label={tr("Changes to {path}", { path: f.path })}
                patch={patch}
              />
            ) : (
              <p className="p-3 text-xs text-muted-foreground">
                {f.binary ? tr("Binary file") : tr("No preview for this file.")}
              </p>
            )}
          </div>
        );
      })}
      {change.truncated && (
        <p className="text-xs text-muted-foreground">
          {tr("Only part of this change fits in the preview.")}
        </p>
      )}
    </div>
  );
}

export function Solutions({
  sessions,
  merged,
  onOpen,
  children,
}: {
  // The conversation, oldest first.
  sessions: SessionEntity[];
  merged: boolean;
  onOpen: (id: string) => void;
  // The task's own change.
  children: ReactNode;
}) {
  const several = sessions.filter((s) => s.agentCount > 1);
  const session =
    several.findLast((s) => s.way === "compare") ?? several.at(-1);
  return session ? (
    <Compared
      key={session.id + ":" + session.generation}
      session={session}
      later={sessions.slice(sessions.indexOf(session) + 1)}
      merged={merged}
      onOpen={onOpen}
    >
      {children}
    </Compared>
  ) : (
    children
  );
}

function Compared({
  session,
  later,
  merged,
  onOpen,
  children,
}: {
  session: SessionEntity;
  later: SessionEntity[];
  merged: boolean;
  onOpen: (id: string) => void;
  children: ReactNode;
}) {
  const { organization } = useWorkspace();
  // An earlier choice continued the session: its newest one takes the next.
  const { steer, canMessage, canContinue } = useSessionControls(
    later.at(-1) ?? session,
  );
  const { agentById } = useFactory();
  const modelLabel = useModelLabel();
  const { members } = useMembers(session.id);
  const [saved, setSaved] = useState<Map<string, Solution>>(new Map());
  const [selected, select] = useState<string>();
  const [confirm, setConfirm] = useState<Solution>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [revision, retry] = useState(0);
  const organizationId = organization.id,
    sessionId = session.id,
    generation = session.generation;
  const candidates = members.filter(
    (m) => m.generation === generation && (m.kind === "lead" || m.isolated),
  );
  // One other solution makes a comparison. In a crew, one other copy is a
  // helper's part of the work.
  const minimum = session.way === "compare" ? 1 : 2;
  const snapshots = JSON.stringify(
    candidates.map((m) => [m.id, m.status, m.endedAt]),
  );
  useEffect(() => {
    const ids = (JSON.parse(snapshots) as [string][]).map(([id]) => id);
    let live = true;
    void Promise.all(
      ids.map(async (memberId) => {
        try {
          return await callCapability<Solution>("getSessionMemberChange", {
            organizationId,
            sessionId,
            generation,
            memberId,
          });
        } catch (e) {
          if (e instanceof CapabilityRequestError && e.category === "not_found")
            return null;
          throw e;
        }
      }),
    ).then(
      (all) => {
        if (live) {
          setError(undefined);
          setSaved(
            new Map(all.flatMap((c) => (c ? [[c.member.id, c] as const] : []))),
          );
        }
      },
      (e: Error) => {
        if (live) setError(errorText(e, tr("The request failed. Try again.")));
      },
    );
    return () => {
      live = false;
    };
  }, [
    organizationId,
    sessionId,
    generation,
    snapshots,
    session.status,
    session.saved,
    revision,
  ]);
  async function askLead(change: Solution) {
    setBusy(true);
    try {
      const next = await callCapability<{ sessionId: string }>(
        "useSessionMemberChange",
        { organizationId, sessionId, generation, memberId: change.member.id },
      );
      setConfirm(undefined);
      onOpen(next.sessionId);
    } catch (e) {
      toast({
        type: "error",
        title: tr("Could not ask the lead"),
        description: errorText(e, tr("The request failed. Try again.")),
      });
    } finally {
      setBusy(false);
    }
  }
  const decision = session.resultSummary?.match(
    /^Selected (\S+) because (.+)$/im,
  );
  const others = candidates.filter((m) => m.kind !== "lead" && saved.has(m.id));
  const chosen = others.find((m) => saved.get(m.id)?.branch === decision?.[1]);
  // A lead which took over another solution has none of its own left.
  const list = [
    ...candidates.filter((m) => m.kind === "lead" && !chosen),
    ...others,
  ];
  // What people asked for last is in the task, else what the lead chose.
  const asked = later
    .filter((s) => s.status !== "failed" && s.status !== "canceled")
    .map((s) =>
      list.find((m) => {
        const head = saved.get(m.id)?.head;
        return !!head && s.prompt.includes(head);
      }),
    )
    .findLast(Boolean);
  const current = asked ?? chosen ?? list.find((m) => m.kind === "lead");
  const shown = list.find((m) => m.id === selected) ?? current;
  const other = shown !== current && shown ? saved.get(shown.id) : undefined;
  return (
    <>
      {(!!error || others.length >= minimum) && (
        <section
          aria-label={tr("Solutions")}
          className="max-h-[48%] shrink-0 overflow-y-auto border-b px-4 py-3 sm:px-6"
        >
          {error ? (
            <div role="alert" className="text-xs">
              {error}{" "}
              <Button size="sm" onClick={() => retry((r) => r + 1)}>
                {tr("Try again")}
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <h2 className="text-[13px] font-semibold">
                {rich("Solutions {count}", {
                  count: (
                    <span className="ml-1 text-muted-foreground">
                      {list.length}
                    </span>
                  ),
                })}
              </h2>
              {chosen && (
                <p className="text-[13px] leading-5 [overflow-wrap:anywhere]">
                  {rich("The lead chose {solution} because {reason}", {
                    solution: (
                      <strong className="font-medium">
                        {shownName(chosen)}
                      </strong>
                    ),
                    reason: decision?.[2],
                  })}
                </p>
              )}
              <div className="divide-y overflow-hidden rounded-xl border">
                {list.map((m) => {
                  const c = saved.get(m.id);
                  const files = c?.files ?? [];
                  const pressed = m === shown;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={pressed}
                      disabled={!c && m !== current}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs focus-ring-inset outline-none hover:bg-muted/50 aria-pressed:bg-muted"
                      onClick={() => select(m.id)}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "size-3.5 shrink-0 rounded-full border-muted-foreground",
                          pressed ? "border-4 border-primary" : "border",
                        )}
                      />
                      <AgentAvatar
                        agent={
                          agentById.get(
                            m.kind === "lead"
                              ? session.agentId
                              : (m.participantId ?? ""),
                          ) ?? { ...m, name: shownName(m) }
                        }
                        size={20}
                      />
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
                        <span className="min-w-0 flex-1 basis-36">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-[13px] font-semibold">
                              {shownName(m)}
                            </span>
                            {m.kind === "lead" && (
                              <span className="text-muted-foreground">
                                {tr("Lead")}
                              </span>
                            )}
                            {m === current && (
                              <StatusChip icon={<Check />} tone="success">
                                {tr("In this task")}
                              </StatusChip>
                            )}
                          </span>
                          <span className="block truncate text-muted-foreground">
                            {m.model ? modelLabel(m.model) : m.codingTool}
                          </span>
                        </span>
                        {c ? (
                          <>
                            <span className="flex w-32 gap-1.5 tabular-nums">
                              {rich(
                                {
                                  one: "{count} file {added} {removed}",
                                  other: "{count} files {added} {removed}",
                                },
                                {
                                  count: files.length,
                                  added: (
                                    <span className="text-success">
                                      +
                                      {files.reduce(
                                        (sum, f) => sum + f.additions,
                                        0,
                                      )}
                                    </span>
                                  ),
                                  removed: (
                                    <span className="text-destructive">
                                      −
                                      {files.reduce(
                                        (sum, f) => sum + f.deletions,
                                        0,
                                      )}
                                    </span>
                                  ),
                                },
                              )}
                            </span>
                            <span className="min-w-20">
                              <Checks checks={c.checks} />
                            </span>
                            <span className="flex min-w-32 justify-between gap-2 text-muted-foreground">
                              <Elapsed member={m} />
                              {price(c.costMicroUsd)}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">
                            {tr("Nothing saved yet")}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}
      {other && (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2 sm:px-6">
          <Detail
            change={other}
            choose={
              !merged && steer && (canMessage || canContinue)
                ? setConfirm
                : undefined
            }
          />
        </div>
      )}
      {/* Kept while another solution shows: a review may be half written. */}
      <div className={cn("flex min-h-0 flex-1 flex-col", other && "hidden")}>
        {children}
      </div>
      {confirm && (
        <Dialog
          title={
            isSolution(confirm.member.name)
              ? tr("Use the {solution}?", {
                  solution: solutionOf(confirm.member).toLowerCase(),
                })
              : tr("Use {name}’s solution?", {
                  name: shownName(confirm.member),
                })
          }
          onClose={() => setConfirm(undefined)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirm(undefined)}>
                {tr("Cancel")}
              </Button>
              <Button disabled={busy} onClick={() => void askLead(confirm)}>
                {tr("Ask the lead")}
              </Button>
            </>
          }
        >
          <p className="text-[13px] leading-5">
            {canContinue
              ? tr(
                  "This starts another session with the lead. The lead will be asked to bring this solution into the task branch and run the project’s checks. You’ll still review the final change before merging, and can choose another solution until then.",
                )
              : tr(
                  "The lead will be asked to bring this solution into the task branch and run the project’s checks. You’ll still review the final change before merging, and can choose another solution until then.",
                )}
          </p>
        </Dialog>
      )}
    </>
  );
}
