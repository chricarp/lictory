import {
  addLink,
  Touched,
  upsertChecks,
  upsertPullRequest,
} from "@lictory/core/code/store";
import { writeCodeProjections } from "@lictory/core/code/projections";
import * as s from "@lictory/core/db/schema";
import { lock } from "@lictory/core/domain/service";
import { recordSessionPullRequest } from "@lictory/core/factory/sessions";
import { createAgent } from "@lictory/core/factory/agents";
import {
  authenticateRunner,
  createRunnerRegistration,
  heartbeat,
  registerRunner,
} from "@lictory/core/factory/runners";
import { withDb, type Seeded } from "./seed";

// What the Factory works with, without a machine or a code host: rows
// written through the domain, so pages show what they show for real ones.

export async function seedAgent(
  seeded: Seeded,
  name: string,
  overrides: Partial<Parameters<typeof createAgent>[3]> = {},
) {
  return withDb((db) =>
    createAgent(db, seeded.owner.id, seeded.organizationId, {
      name,
      handle: `${name.toLowerCase()}_${crypto.randomUUID().slice(0, 6)}`,
      kind: "runner",
      harness: "claude-code",
      access: "write",
      ...overrides,
    }),
  );
}

// A machine that said it is online once: enough to take sessions for the
// next minute.
export async function seedMachine(seeded: Seeded, name: string) {
  return withDb(async (db) => {
    const { token } = await createRunnerRegistration(
      db,
      seeded.owner.id,
      seeded.organizationId,
      { personal: false },
    );
    const { credential } = await registerRunner(db, {
      token,
      name,
      os: "linux",
      arch: "x64",
      version: "1",
      harnesses: [{ id: "claude-code", version: "2.1.0" }],
      maxSessions: 4,
      isolation: "host",
    });
    const machine = (await authenticateRunner(db, credential))!;
    await heartbeat(db, machine, {
      os: "linux",
      arch: "x64",
      version: "1",
      harnesses: [{ id: "claude-code", version: "2.1.0" }],
      maxSessions: 4,
      isolation: "host",
      sessions: [],
    });
    return machine;
  });
}

// A repository of a connected host, used by the seeded project. Nothing
// answers behind it.
export async function seedRepository(
  seeded: Seeded,
  fullName: string,
  isDefault = true,
) {
  return withDb((db) =>
    db.transaction(async (tx) => {
      const { organizationId, projectId, owner } = seeded;
      await lock(tx, organizationId);
      const [connection] = await tx
        .insert(s.codeConnection)
        .values({
          organizationId,
          provider: "github",
          name: "GitHub",
          baseUrl: "https://github.com",
          authKind: "token",
          accountLabel: "acme",
          encryptedCredential: "none",
          encryptedWebhookSecret: "none",
          lastVerifiedAt: new Date(),
          createdById: owner.id,
        })
        .returning();
      const [repository] = await tx
        .insert(s.codeRepository)
        .values({
          organizationId,
          connectionId: connection!.id,
          externalId: crypto.randomUUID(),
          fullName,
          defaultBranch: "main",
          webUrl: `https://github.com/${fullName}`,
          cloneUrl: `https://github.com/${fullName}.git`,
          visibility: "private",
          lastSyncedAt: new Date(),
        })
        .returning();
      await tx.insert(s.codeRepositoryProject).values({
        organizationId,
        repositoryId: repository!.id,
        projectId,
        linkedById: owner.id,
        isDefault,
      });
      const touched = new Touched();
      touched.connectionIds.add(connection!.id);
      touched.repositoryIds.add(repository!.id);
      await writeCodeProjections(tx, organizationId, touched.toTouch());
      return repository!;
    }),
  );
}

// An agent's pull request for a work item, its checks passed.
export async function seedPullRequest(
  seeded: Seeded,
  repository: typeof s.codeRepository.$inferSelect,
  input: {
    number: number;
    title: string;
    workItemId: string;
    agentId: string;
    agentSessionId?: string;
    state?: "open" | "merged";
  },
) {
  return withDb((db) =>
    db.transaction(async (tx) => {
      const { organizationId, projectId, owner } = seeded;
      await lock(tx, organizationId);
      const touched = new Touched();
      const now = new Date();
      const url = `${repository.webUrl}/pull/${input.number}`;
      const headSha = crypto.randomUUID().replaceAll("-", "").padEnd(40, "0");
      const { id } = await upsertPullRequest(
        tx,
        repository,
        {
          externalId: String(input.number),
          number: input.number,
          title: input.title,
          body: "",
          state: input.state ?? "open",
          draft: false,
          authorLogin: "acme-bot",
          authorIsBot: true,
          headBranch: `lictory/${input.number}`,
          headSha,
          baseBranch: repository.defaultBranch,
          reviewDecision: "none",
          requestedReviewers: [],
          approvedBy: [],
          mergeable: true,
          webUrl: url,
          mergedAt: input.state === "merged" ? now : null,
          mergedByLogin: null,
          closedAt: null,
          createdAt: now,
          updatedAt: now,
        },
        touched,
        {
          openedById: owner.id,
          openedVia: null,
          agentId: input.agentId,
          agentSessionId: input.agentSessionId ?? null,
        },
      );
      await upsertChecks(
        tx,
        repository,
        headSha,
        {
          state: "success",
          runs: [{ name: "test", state: "success", url: null }],
        },
        touched,
      );
      await addLink(
        tx,
        {
          organizationId,
          projectId,
          workItemId: input.workItemId,
          repositoryId: repository.id,
          target: "pull_request",
          targetId: id,
          source: "agent_session",
          createdById: owner.id,
          agentSessionId: input.agentSessionId ?? null,
          ref: `#${input.number}`,
          url,
        },
        touched,
      );
      await writeCodeProjections(tx, organizationId, touched.toTouch());
      if (input.agentSessionId)
        await recordSessionPullRequest(tx, {
          organizationId,
          sessionId: input.agentSessionId,
          pullRequestId: id,
          url,
          title: input.title,
          number: input.number,
        });
      return id;
    }),
  );
}
