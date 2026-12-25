import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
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
import { Elapsed } from "./crew-rail";
import { useFactory, useMembers } from "./store";
import { useSessionControls } from "./session-panel";

type Solution = Awaited<ReturnType<typeof memberChange>>;

function price(value: number | null) {
  if (value === null) return "Price unknown";
  if (value > 0 && value < 10000) return "< $0.01";
  return `$${(value / 1_000_000).toFixed(2)}`;
}

function Checks({ checks }: { checks: Solution["checks"] }) {
  if (!checks.length) return <span>No checks</span>;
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
      {passed}/{checks.length} passed
    </span>
  );
}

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
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
          {change.branch} · {change.head.slice(0, 8)}
        </span>
        {choose && (
          <Button size="sm" onClick={() => choose(change)}>
            Use this one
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
              ? "Running"
              : check.exitCode === 0
                ? "Passed"
                : "Failed"}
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
              <PatchView label={`Changes to ${f.path}`} patch={patch} />
            ) : (
              <p className="p-3 text-xs text-muted-foreground">
                {f.binary ? "Binary file" : "No preview for this file."}
              </p>
            )}
          </div>
        );
      })}
      {change.truncated && (
        <p className="text-xs text-muted-foreground">
          Only part of this change fits in the preview.
        </p>
      )}
    </div>
  );
}

export function Solutions({
  standalone,
  session,
  merged,
  onOpen,
}: {
  session: SessionEntity;
  merged: boolean;
  standalone: boolean;
  onOpen: (id: string) => void;
}) {
  const { organization } = useWorkspace();
  const { steer, canMessage, canContinue } = useSessionControls(session);
  const { agentById } = useFactory();
  const { members } = useMembers(session.id);
  const [list, setList] = useState<Solution[]>([]);
  const [selected, select] = useState<string>();
  const [confirm, setConfirm] = useState<Solution>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [revision, retry] = useState(0);
  const organizationId = organization.id,
    sessionId = session.id,
    generation = session.generation;
  // In a two-agent comparison the lead's solution is the task diff below.
  const minimum = session.way === "compare" ? 1 : 2;
  const snapshots = JSON.stringify(
    members
      .filter((m) => m.generation === generation && m.isolated)
      .map((m) => [m.id, m.status, m.endedAt]),
  );
  useEffect(() => {
    const ids = (JSON.parse(snapshots) as [string][]).map(([id]) => id);
    if (ids.length < minimum) return;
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
          setList(all.filter((c) => c !== null));
        }
      },
      (e: Error) => {
        if (live) setError(e.message);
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
    minimum,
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
        title: "Could not ask the lead",
        description: (e as Error).message,
      });
    } finally {
      setBusy(false);
    }
  }
  if (error)
    return (
      <div role="alert" className="p-3 text-xs">
        {error}{" "}
        <Button size="sm" onClick={() => retry((r) => r + 1)}>
          Try again
        </Button>
      </div>
    );
  if (list.length < minimum) return null;
  const decision = session.resultSummary?.match(
    /^Selected (\S+) because (.+)$/im,
  );
  const chosen = list.find((c) => c.branch === decision?.[1]);
  const inspecting = list.find((c) => c.member.id === selected);
  return (
    <section
      aria-label="Solutions"
      className={cn(
        "border-b px-4 py-3 sm:px-6",
        !standalone && "shrink-0 overflow-y-auto",
        !standalone && (inspecting ? "max-h-[78%]" : "max-h-[48%]"),
      )}
    >
      <div className={cn("space-y-2", standalone && "mx-auto max-w-4xl")}>
        <h2 className="text-[13px] font-semibold">
          {list.length === 1 ? (
            "Compare with the lead’s change"
          ) : (
            <>
              Solutions{" "}
              <span className="ml-1 text-muted-foreground">{list.length}</span>
            </>
          )}
        </h2>
        {chosen && (
          <p className="text-[13px] leading-5 [overflow-wrap:anywhere]">
            The lead chose{" "}
            <strong className="font-medium">{chosen.member.name}</strong>{" "}
            because {decision?.[2]}
          </p>
        )}
        <div className="divide-y rounded-xl border">
          {list.map((c) => {
            const { member: m, files } = c;
            const open = inspecting === c;
            return (
              <div key={m.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs focus-ring-inset outline-none hover:bg-muted/50 aria-expanded:bg-muted/50"
                  aria-expanded={open}
                  onClick={() => select(open ? undefined : m.id)}
                >
                  <AgentAvatar
                    agent={agentById.get(m.participantId ?? "") ?? m}
                    size={20}
                  />
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="min-w-0 flex-1 basis-36">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-semibold">
                          {m.name}
                        </span>
                        {c === chosen && (
                          <StatusChip icon={<Check />} tone="success">
                            Chosen
                          </StatusChip>
                        )}
                      </span>
                      {m.model !== m.name && (
                        <span className="block truncate text-muted-foreground">
                          {m.model ?? m.codingTool}
                        </span>
                      )}
                    </span>
                    <span className="flex w-32 gap-1.5 tabular-nums">
                      {files.length} {files.length === 1 ? "file" : "files"}{" "}
                      <span className="text-success">
                        +{files.reduce((sum, f) => sum + f.additions, 0)}
                      </span>{" "}
                      <span className="text-destructive">
                        −{files.reduce((sum, f) => sum + f.deletions, 0)}
                      </span>
                    </span>
                    <span className="w-20">
                      <Checks checks={c.checks} />
                    </span>
                    <span className="flex w-32 justify-between gap-2 text-muted-foreground">
                      <Elapsed member={m} />
                      {price(c.costMicroUsd)}
                    </span>
                  </span>
                  {open ? (
                    <ChevronDown className="size-4" aria-hidden />
                  ) : (
                    <ChevronRight className="size-4" aria-hidden />
                  )}
                </button>
                {open && (
                  <div className="px-3">
                    <Detail
                      change={c}
                      choose={
                        !merged && steer && (canMessage || canContinue)
                          ? setConfirm
                          : undefined
                      }
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {confirm && (
        <Dialog
          title={`Use ${confirm.member.name}’s solution?`}
          onClose={() => setConfirm(undefined)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirm(undefined)}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={() => void askLead(confirm)}>
                Ask the lead
              </Button>
            </>
          }
        >
          <p className="text-[13px] leading-5">
            {canContinue ? "This starts another session with the lead. " : ""}
            The lead will be asked to bring this solution into the task branch
            and run the project’s checks. You’ll still review the final change
            before merging.
          </p>
        </Dialog>
      )}
    </section>
  );
}
