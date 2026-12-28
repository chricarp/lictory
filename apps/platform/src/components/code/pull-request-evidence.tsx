import { sessionTitle } from "@lictory/core/factory/entities";
import {
  Circle,
  CircleCheckBig,
  ClipboardCheck,
  FileCheck2,
  Bot,
} from "lucide-react";
import {
  doneCheckLabel,
  effectiveDoneChecks,
  type DoneEvaluationEntity,
} from "@lictory/core/claims/contracts";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import type { Entity, WorkItem } from "@lictory/core/contracts/protocol";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import {
  byType,
  identifier,
  refinementMeta,
  relativeTime,
  type Project,
} from "@lictory/core/lib/work-items";
import { StatusChip, StatusDot } from "@lictory/ui/status-chip";
import { Link } from "@lictory/platform/lib/navigation";
import { sessionState } from "@lictory/platform/lib/session-state";
import {
  useItemView,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import {
  useFactory,
  useSession,
} from "@lictory/platform/components/factory/store";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  AgentActor,
  AgentAvatar,
} from "@lictory/platform/components/identity/actor";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import { deliveredEvidence } from "@lictory/platform/components/claims/claim-state";
import { tr, trc, trServer } from "@lictory/core/i18n/text";

// Beside a code pull request, the evidence a person merges on: what the
// linked work is and whether it was agreed (readiness, the accepted
// revision), where it stands against its Definition of Done, and, for an
// agent's change, the session that wrote it. Everything is read from
// synchronized state; nothing here is the agent's own report.

export function PullRequestEvidence({ pr }: { pr: CodePullRequestEntity }) {
  const { items, projects } = useWorkspace();
  const linked = pr.links.flatMap((link) => {
    const item = items.find((i) => i.id === link.workItemId);
    const project = projects.find((p) => p.id === link.projectId);
    return item && project ? [{ item, project }] : [];
  });
  return (
    <>
      {pr.agentSessionId && <AgentSession sessionId={pr.agentSessionId} />}
      <Panel
        title={tr("Delivers")}
        icon={<FileCheck2 />}
        count={linked.length}
        empty={tr(
          "Not linked to a work item. Name its key in the title, description or branch.",
        )}
      >
        {linked.map(({ item, project }) => (
          <LinkedItem key={item.id} item={item} project={project} />
        ))}
      </Panel>
    </>
  );
}

// The facts a merge rests on, always in the same four rows, each saying
// "not yet" rather than disappearing: delivery status, the specification
// (the item's own, or its parent's for a Task or Subtask) with its
// readiness, the accepted revision, and the Definition of Done.
function LinkedItem({ item, project }: { item: WorkItem; project: Project }) {
  const { organization, items, projects, delivery, view } = useWorkspace();
  const definition = byType(
    Object.values(view.entities),
    "definitionOfDone",
  ).find((d) => d.projectId === project.id);
  // The item's own rows (its Definition of Done evaluation) load with it.
  const { entities } = useItemView(item.id);
  const done = entities.find(
    (e): e is DoneEvaluationEntity =>
      e.type === "doneEvaluation" && e.workItemId === item.id,
  );
  const key = identifier(project, item.number);
  const status = delivery.statuses.get(item.statusId);
  const parent =
    !item.refinementState && item.parentId
      ? items.find((i) => i.id === item.parentId)
      : undefined;
  const spec = item.refinementState
    ? item
    : parent?.refinementState
      ? parent
      : undefined;
  const specKey =
    spec && spec !== item
      ? identifier(
          projects.find((p) => p.id === spec.projectId),
          spec.number,
        )
      : null;
  const ready = spec?.refinementState === "ready";
  const passedDone = done?.checks.filter((c) => c.passed).length ?? 0;
  // A Done item's evaluation left the projection; its record stays.
  const category = status?.category;
  const delivered =
    !done && category === "done"
      ? deliveredEvidence(
          entities.filter(
            (e): e is Extract<Entity, { type: "activity" }> =>
              e.type === "activity" && e.workItemId === item.id,
          ),
        )
      : undefined;
  const muted = "text-muted-foreground";
  return (
    <li className="px-3.5 py-3">
      <Link
        href={paths.item(organization.slug, project.key, key)}
        className="flex min-w-0 items-baseline gap-2 rounded-sm text-[13px] leading-5 focus-ring outline-none hover:underline"
      >
        <span className="shrink-0 font-mono text-xs text-muted-foreground">
          {key}
        </span>
        <span className="min-w-0 truncate font-medium">{item.title}</span>
      </Link>
      <dl className="mt-2 grid gap-1.5 text-xs">
        {status && (
          <Fact label={tr("Status")}>
            <StatusChip
              tone={
                status.category === "done"
                  ? "success"
                  : status.category === "started"
                    ? "info"
                    : "neutral"
              }
              icon={<StatusDot />}
            >
              {status.name}
            </StatusChip>
          </Fact>
        )}
        <Fact label={tr("Specification")}>
          {spec?.refinementState ? (
            <StatusChip
              tone={ready ? "success" : "attention"}
              icon={<ClipboardCheck />}
              title={
                specKey
                  ? tr("{passed} of {total} readiness checks pass on {item}", {
                      passed: spec.readinessPassed,
                      total: spec.readinessTotal,
                      item: specKey,
                    })
                  : tr("{passed} of {total} readiness checks pass", {
                      passed: spec.readinessPassed,
                      total: spec.readinessTotal,
                    })
              }
            >
              {specKey ? `${specKey} · ` : ""}
              {tr(refinementMeta[spec.refinementState].label)} ·{" "}
              {spec.readinessPassed}/{spec.readinessTotal}
            </StatusChip>
          ) : (
            <span className={muted}>
              {trc("feminine", "None for this item")}
            </span>
          )}
        </Fact>
        {spec && (
          <Fact label={trc("feminine", "Accepted")}>
            {spec.committedRevisionNumber != null ? (
              <>
                <span>
                  {tr("Revision {revisionNumber}", {
                    revisionNumber: spec.committedRevisionNumber,
                  })}
                </span>
                {spec.committedRevisionId !== spec.revisionId && (
                  <span className={muted}>
                    {" · "}
                    {tr("now {revision}", { revision: spec.revisionNumber })}
                  </span>
                )}
              </>
            ) : (
              <span className={muted}>{tr("No revision accepted yet")}</span>
            )}
          </Fact>
        )}
        <Fact label={tr("Done")}>
          {done && done.checks.length > 0 ? (
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span className="tabular-nums">
                {tr("{passed} of {total}", {
                  passed: passedDone,
                  total: done.checks.length,
                })}
              </span>
              <span aria-hidden className="flex max-w-24 flex-1 gap-0.5">
                {done.checks.map((c) => (
                  <span
                    key={c.key}
                    className={cn(
                      "h-1.5 flex-1 rounded-full",
                      c.passed ? "bg-success" : "inset-ring inset-ring-input",
                    )}
                  />
                ))}
              </span>
            </span>
          ) : delivered ? (
            <span className="flex items-center gap-1.5">
              <CircleCheckBig aria-hidden className="size-3.5 text-success" />
              {tr(
                {
                  one: "{count} of {count} passed",
                  other: "{count} of {count} passed",
                },
                { count: delivered.checks.length },
              )}
              <span className={muted}>· {relativeTime(delivered.at)}</span>
            </span>
          ) : category === "done" ? (
            <span className={muted}>{tr("Moved to Done by a person")}</span>
          ) : category === "canceled" ? (
            <span className={muted}>{tr("Canceled")}</span>
          ) : (
            <span className={muted}>{tr("Not yet")}</span>
          )}
        </Fact>
      </dl>
      {!done &&
        !delivered &&
        category !== "done" &&
        category !== "canceled" && (
          // What Done will need, checked from when work starts: a list
          // named once, not "Done needs:" before every line.
          <ul
            aria-label={tr("What Done needs for {key}", { key })}
            className="mt-2 space-y-0.5 text-xs text-muted-foreground"
          >
            {effectiveDoneChecks(definition).map((c) => (
              <li key={c.id} className="flex items-start gap-1.5">
                <Circle aria-hidden className="mt-0.5 size-3 shrink-0" />
                {doneCheckLabel(c)}
              </li>
            ))}
          </ul>
        )}
      {done && done.checks.some((c) => !c.passed) && (
        <ul
          aria-label={tr("Done checks not met yet for {key}", { key })}
          className="mt-2 space-y-0.5 text-xs text-muted-foreground"
        >
          {done.checks
            .filter((c) => !c.passed)
            .map((c) => (
              <li
                key={c.key}
                title={c.detail && trServer(c.detail)}
                className="flex items-start gap-1.5"
              >
                <Circle aria-hidden className="mt-0.5 size-3 shrink-0" />
                {/* A sign-off is named by a person. */}
                {c.kind === "acceptance_verified" ? c.label : trServer(c.label)}
              </li>
            ))}
        </ul>
      )}
      {done?.passed && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-success">
          <CircleCheckBig aria-hidden className="size-3.5" />
          {tr("Every Definition of Done check passes.")}
        </p>
      )}
    </li>
  );
}

function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-5 items-center gap-2">
      <dt className="w-[5.5rem] shrink-0 text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center">{children}</dd>
    </div>
  );
}

// The agent session that opened this change: who (the agent and the
// person it acts for) and where it stands.
function AgentSession({ sessionId }: { sessionId: string }) {
  const { organization, memberName } = useWorkspace();
  const { session } = useSession(sessionId);
  const { agentById } = useFactory();
  if (!session) return null;
  const agent = agentById.get(session.agentId);
  return (
    <Panel title={tr("Agent session")} icon={<Bot />}>
      <ListRow
        href={factoryPaths.session(organization.slug, session.id)}
        leading={agent ? <AgentAvatar agent={agent} size={20} /> : undefined}
        title={sessionTitle(session.title)}
        meta={
          <AgentActor agent={agent} ownerId={agent?.ownerId} avatar={false} />
        }
        chips={
          <SessionStateChip
            state={sessionState(session, {
              decider: memberName(agent?.ownerId ?? session.requestedById),
            })}
          />
        }
      />
    </Panel>
  );
}
