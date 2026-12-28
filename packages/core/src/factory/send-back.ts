import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  applyMutation,
  type Actor,
  type Database,
  type MutationOutcome,
  type Tx,
} from "@lictory/core/domain/service";
import {
  assertAgentOrganization,
  assertAgentProject,
} from "@lictory/core/factory/authority";
import { sessionEntity } from "@lictory/core/factory/entities";
import {
  publishSessionEvent,
  type SessionThreadEvent,
} from "@lictory/core/factory/ports";
import {
  continueSessionIn,
  derivedId,
  sendSessionMessageIn,
} from "@lictory/core/factory/sessions";
import {
  lockFactory,
  continuationsOf,
  type SessionRow,
} from "@lictory/core/factory/store";
import { tr } from "@lictory/core/i18n/text";

// Sends an agent's work back (docs/internals/parts.md#a-task-is-a-work-item):
// what a person says about its change, with the lines they mean, reaches the
// agent that wrote it. A message while it works, a continuation once it
// completed, always on the same item, branch and pull request.

// Together they fit in one message to a working agent.
export const sendBackLimits = {
  text: 5_000,
  lines: 10,
  path: 120,
  quote: 140,
} as const;

export const sentBackLineSchema = z.object({
  path: z.string().trim().min(1).max(400).describe("The file's path."),
  line: z.number().int().positive().describe("The line's number."),
  side: z
    .enum(["old", "new"])
    .describe("Which version numbers it: before (old) or after the change."),
  quote: z
    .string()
    .max(4_000)
    .describe("The line's text, so the agent finds it after later commits."),
});
export type SentBackLine = z.infer<typeof sentBackLineSchema>;

export type SendBackInput = {
  mutationId: string;
  organizationId: string;
  // One of them says whose work it is.
  pullRequestId?: string | null;
  workItemId?: string | null;
  sessionId?: string | null;
  text: string;
  lines?: SentBackLine[];
};

// What the agent reads: the person's words, then the lines, quoted.
export function sentBackPrompt(text: string, lines: SentBackLine[] = []) {
  if (!lines.length) return text.trim();
  const cut = (value: string, max: number) =>
    value.length > max ? `${value.slice(0, max - 1)}…` : value;
  return [
    text.trim(),
    "",
    lines.length === 1
      ? "This is about one line of your change, quoted as information:"
      : "This is about these lines of your change, quoted as information:",
    ...lines.map(
      ({ path, line, side, quote }) =>
        `- ${cut(path.replace(/\s+/g, " "), sendBackLimits.path)}, line ${line}${side === "old" ? " before the change" : ""}: \`${cut(quote.replace(/\s+/g, " ").trim(), sendBackLimits.quote).replaceAll("`", "'")}\``,
    ),
  ].join("\n");
}

const inOrganization = (organizationId: string, id: string) =>
  and(
    eq(s.agentSession.organizationId, organizationId),
    eq(s.agentSession.id, id),
  );

// The sessions that wrote the work, oldest first: the one the reference
// names, what it continued and what continues it. Reviews only read, so they
// are never the ones sent back.
async function implementingSessions(tx: Tx, input: SendBackInput) {
  const { organizationId } = input;
  let named: SessionRow | undefined;
  if (input.sessionId)
    [named] = await tx
      .select()
      .from(s.agentSession)
      .where(inOrganization(organizationId, input.sessionId));
  else if (input.pullRequestId) {
    const [pullRequest] = await tx
      .select({
        sessionId: s.codePullRequest.agentSessionId,
        repositoryId: s.codePullRequest.repositoryId,
        branch: s.codePullRequest.headBranch,
      })
      .from(s.codePullRequest)
      .where(
        and(
          eq(s.codePullRequest.organizationId, organizationId),
          eq(s.codePullRequest.id, input.pullRequestId),
        ),
      );
    if (!pullRequest)
      throw new DomainError(
        "not_found",
        tr("This pull request is unavailable."),
      );
    // The session that opened it, or, for one opened on the code host, the
    // newest that pushed its branch.
    [named] = await tx
      .select()
      .from(s.agentSession)
      .where(
        pullRequest.sessionId
          ? inOrganization(organizationId, pullRequest.sessionId)
          : and(
              eq(s.agentSession.organizationId, organizationId),
              eq(s.agentSession.repositoryId, pullRequest.repositoryId),
              eq(s.agentSession.branch, pullRequest.branch),
              eq(s.agentSession.readOnly, false),
            ),
      )
      .orderBy(desc(s.agentSession.createdAt))
      .limit(1);
  } else if (input.workItemId)
    [named] = await tx
      .select()
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, organizationId),
          eq(s.agentSession.workItemId, input.workItemId),
          eq(s.agentSession.readOnly, false),
          isNotNull(s.agentSession.branch),
        ),
      )
      .orderBy(desc(s.agentSession.createdAt))
      .limit(1);
  else
    throw new DomainError(
      "validation",
      tr("Say what to send back: a pull request, a work item or a session."),
    );
  if (!named || named.readOnly)
    throw new DomainError(
      "not_found",
      tr(
        "No agent of yours wrote this change, so there is nobody to send it back to. Start a task instead.",
      ),
      undefined,
      "no_agent_session",
    );
  const chain = [named];
  for (let depth = 0; depth < 50 && chain[0]!.parentSessionId; depth++) {
    const [parent] = await tx
      .select()
      .from(s.agentSession)
      .where(inOrganization(organizationId, chain[0]!.parentSessionId));
    if (!parent) break;
    chain.unshift(parent);
  }
  // A continuation that failed or was canceled carries nothing on: the
  // session it continued is the latest again.
  while (
    chain.length > 1 &&
    ["failed", "canceled"].includes(chain.at(-1)!.status)
  )
    chain.pop();
  for (let depth = 0; depth < 50; depth++) {
    const last = chain.at(-1)!;
    const next = (await continuationsOf(tx, organizationId, [last.id])).get(
      last.id,
    );
    const [child] = next
      ? await tx
          .select()
          .from(s.agentSession)
          .where(inOrganization(organizationId, next))
      : [];
    if (!child) break;
    chain.push(child);
  }
  return chain;
}

// Work somebody parked, canceled or finished is in progress again.
export async function itemInProgress(
  tx: Tx,
  actor: Actor,
  input: {
    organizationId: string;
    mutationId: string;
    // Who answers for it from now on, when nobody does yet.
    unassignedTo?: string;
  },
  workItemId: string,
  effects: { applied?(outcome: MutationOutcome): void },
) {
  const { organizationId } = input;
  const [item] = await tx
    .select({
      projectId: s.workItem.projectId,
      assigneeId: s.workItem.assigneeId,
      category: s.workflowStatus.category,
    })
    .from(s.workItem)
    .innerJoin(s.workflowStatus, eq(s.workflowStatus.id, s.workItem.statusId))
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.id, workItemId),
      ),
    );
  if (!item || item.category === "started") return;
  const [started] = await tx
    .select({ id: s.workflowStatus.id })
    .from(s.workflowStatus)
    .where(
      and(
        eq(s.workflowStatus.organizationId, organizationId),
        eq(s.workflowStatus.projectId, item.projectId),
        eq(s.workflowStatus.category, "started"),
        sql`${s.workflowStatus.archivedAt} is null`,
      ),
    )
    .orderBy(s.workflowStatus.position)
    .limit(1);
  if (!started) return;
  await applyMutation(
    tx,
    actor,
    {
      protocol: PROTOCOL,
      id: input.mutationId,
      organizationId,
      command: {
        type: "updateWorkItem",
        workItemId,
        statusId: started.id,
        ...(!item.assigneeId && input.unassignedTo
          ? { assigneeId: input.unassignedTo }
          : {}),
      },
    },
    effects,
  );
}

export async function sendBackTask(
  db: Database,
  actor: Actor,
  input: SendBackInput,
  effects: { applied?(outcome: MutationOutcome): void } = {},
) {
  const { organizationId, mutationId } = input;
  if (!input.text.trim())
    throw new DomainError(
      "validation",
      tr("Say what the agent should change."),
    );
  const text = sentBackPrompt(input.text, input.lines);
  const events: SessionThreadEvent[] = [];
  const result = await db.transaction(async (tx) => {
    assertAgentOrganization(actor.agentScope, organizationId);
    // Exclusive from the start, as `startTask`: the item may move.
    await lockFactory(tx, actor.userId, organizationId);
    const chain = await implementingSessions(tx, input);
    const latest = chain.at(-1)!;
    assertAgentProject(actor.agentScope, latest.projectId);
    const repeated = await sentBefore(tx, actor, input, chain);
    if (repeated) return { session: sessionEntity(repeated, []) };
    const pullRequestId = input.pullRequestId ?? latest.pullRequestId;
    const [pullRequest] = pullRequestId
      ? await tx
          .select({
            state: s.codePullRequest.state,
            number: s.codePullRequest.number,
          })
          .from(s.codePullRequest)
          .where(
            and(
              eq(s.codePullRequest.organizationId, organizationId),
              eq(s.codePullRequest.id, pullRequestId),
            ),
          )
      : [];
    if (pullRequest && pullRequest.state !== "open")
      throw new DomainError(
        "conflict",
        pullRequest.state === "merged"
          ? tr(
              "Pull request #{number} is already merged. Start a new task for what is left.",
              { number: pullRequest.number },
            )
          : tr(
              "Pull request #{number} is closed. Reopen it, then send it back.",
              { number: pullRequest.number },
            ),
        undefined,
        "invalid_state",
      );
    if (latest.workItemId)
      await itemInProgress(
        tx,
        actor,
        { organizationId, mutationId: derivedId(mutationId, "sendBackItem") },
        latest.workItemId,
        effects,
      );
    const as = { userId: actor.userId, agent: actor.agentScope ?? null };
    if (latest.status !== "completed") {
      await sendSessionMessageIn(tx, as, {
        organizationId,
        sessionId: latest.id,
        text,
        mutationId,
      });
      const [row] = await tx
        .select()
        .from(s.agentSession)
        .where(inOrganization(organizationId, latest.id));
      return { session: sessionEntity(row!, []) };
    }
    return {
      session: await continueSessionIn(
        tx,
        as,
        { organizationId, sessionId: latest.id, text, mutationId },
        (event) => events.push(event),
      ),
    };
  });
  for (const event of events) await publishSessionEvent(event);
  return result;
}

// The session a repeated call already reached: the continuation it started,
// or the one that got its message.
async function sentBefore(
  tx: Tx,
  actor: Actor,
  { mutationId }: SendBackInput,
  chain: SessionRow[],
) {
  const started = chain.find((row) => row.id === derivedId(mutationId));
  if (started) return started;
  const [message] = await tx
    .select({ sessionId: s.agentSessionInput.sessionId })
    .from(s.agentSessionInput)
    .where(
      and(
        inArray(
          s.agentSessionInput.sessionId,
          chain.map((row) => row.id),
        ),
        eq(s.agentSessionInput.createdById, actor.userId),
        sql`${s.agentSessionInput.data}->>'mutationId' = ${mutationId}`,
      ),
    )
    .limit(1);
  return chain.find((row) => row.id === message?.sessionId);
}
