import { and, desc, eq } from "drizzle-orm";
import * as Y from "yjs";
import * as s from "@lictory/core/db/schema";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import { postMessage } from "@lictory/core/channels/writer";
import { claimItem, releaseClaim } from "@lictory/core/claims/service";
import { seedOrganization } from "@lictory/core/domain/organization";
import {
  directory,
  executeMutation,
  type Database,
} from "@lictory/core/domain/service";
import { canEditSpecificationDraft } from "@lictory/core/domain/specification-draft-access";
import { refreshSpecificationDraftProjection } from "@lictory/core/domain/specification-drafts";
import { appendDraftUpdates, type DraftRef } from "@lictory/core/spaces/drafts";

// The write-path benchmark: one organization whose project grows to a chosen
// number of items, and a representative set of commands to run against it,
// with the two writers that work outside the command boundary (a message in
// Lictory Channels, an edit of a live draft).
// `scripts/benchmark-write-path.ts` reports their cost as the project grows;
// `write-path.test.ts` holds the deterministic part (statements and rows per
// command) to a budget.

const specification = (bytes: number) => {
  const base =
    "## Behaviour\n\nWhen the provider times out, the payment is retried with the original transaction id.\n\n## Acceptance criteria\n\n- Retries reuse the id\n- Customers are charged once\n";
  const sentence =
    "The provider may answer after the client timeout; the first answer wins and the late one is recorded for reconciliation. ";
  const missing = Math.max(0, bytes - base.length);
  return missing
    ? `${base}\n\n## Failure behaviour\n\n${sentence
        .repeat(Math.ceil(missing / sentence.length))
        .slice(0, missing)}`
    : base;
};

const priorities = ["low", "medium", "high", "urgent"] as const;

export type Scenario = {
  name: string;
  // Untimed preparation of one sample; what it returns reaches `command`.
  setup?: (sample: number) => Promise<unknown>;
  // The domain command to apply, or for a writer outside the command
  // boundary the write itself.
  command?: (sample: number, prepared: unknown) => Command | Promise<Command>;
  write?: (sample: number, prepared: unknown) => Promise<unknown>;
  // Untimed: puts back what the sample changed, so samples do not pile up.
  cleanup?: (sample: number, prepared: unknown) => Promise<void>;
  actor?: "owner" | "reviewer";
};

export async function writePathFixture(
  db: Database,
  options: { members?: number; specificationBytes?: number } = {},
) {
  const organizationId = crypto.randomUUID();
  const tag = organizationId.slice(0, 8);
  const now = new Date();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Write path",
    slug: `write-path-${tag}`,
    createdAt: now,
  });
  const people = Array.from({ length: options.members ?? 10 }, (_, index) => ({
    id: crypto.randomUUID(),
    email: `write-path-${index}-${tag}@benchmark.test`,
    name: `Person ${index}`,
  }));
  await db.insert(s.user).values(
    people.map((person) => ({
      ...person,
      emailVerified: true,
      handle: `w${person.id.replaceAll("-", "").slice(0, 20)}`,
    })),
  );
  await db.insert(s.member).values(
    people.map((person, index) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId: person.id,
      role: index === 0 ? "owner" : "member",
      createdAt: now,
    })),
  );
  await seedOrganization(db, organizationId);
  const ownerId = people[0]!.id;
  const reviewerId = people[1]!.id;
  // An agent acting for the owner, as MCP calls it.
  const agent = {
    userId: ownerId,
    surface: "mcp" as const,
    agentId: `token-${tag}`,
    agentName: "Forge",
    client: "benchmark",
  };
  const run = (command: Command, actor: "owner" | "reviewer" = "owner") =>
    executeMutation(
      db,
      { userId: actor === "owner" ? ownerId : reviewerId },
      { protocol: PROTOCOL, id: crypto.randomUUID(), organizationId, command },
    );

  const projectId = crypto.randomUUID();
  await run({
    type: "createProject",
    visibility: "organization",
    projectId,
    name: "Write path",
    key: `W${tag.toUpperCase().replace(/[^A-Z]/g, "X")}`.slice(0, 6),
  });
  const roster = await directory(db, ownerId, organizationId);
  const typeId = (name: string) =>
    roster.types.find((type) => type.name === name)!.id;
  const statusId = (category: string) =>
    roster.statuses.find(
      (status) =>
        status.projectId === projectId && status.category === category,
    )!.id;
  const statusByName = (name: string) =>
    roster.statuses.find(
      (status) => status.projectId === projectId && status.name === name,
    )!.id;
  const disciplineId = (name: string) =>
    roster.disciplines.find(
      (discipline) =>
        discipline.projectId === projectId && discipline.name === name,
    )!.id;
  const engineering = disciplineId("Engineering");
  await run({
    type: "setDisciplineMember",
    projectId,
    disciplineId: engineering,
    userId: reviewerId,
    member: true,
  });
  const labelId = crypto.randomUUID();
  await run({
    type: "createLabel",
    projectId,
    labelId,
    name: "benchmark",
    color: "blue",
  });

  const description = specification(options.specificationBytes ?? 220);
  const epics: string[] = [];
  const stories: string[] = [];
  const parents = new Map<string, string>();
  const createItem = (workItemId: string): Command => {
    const epic = (epics.length + stories.length) % 20 === 0;
    const parentId = epic ? null : epics.at(-1)!;
    if (epic) epics.push(workItemId);
    else {
      stories.push(workItemId);
      parents.set(workItemId, parentId!);
    }
    return {
      type: "createWorkItem",
      projectId,
      workItemId,
      typeId: typeId(epic ? "Epic" : "Story"),
      parentId,
      title: `${epic ? "Epic" : "Story"} ${epics.length + stories.length}: retry failed payments with idempotent keys`,
      description,
    };
  };
  // Scenarios work on disjoint groups of stories, so one never leaves an item
  // in a state another refuses (a ready specification cannot be edited).
  const groups = [
    "property",
    "text",
    "review",
    "relation",
    "archive",
    "branch",
    "stale",
  ];
  const pick = (group: (typeof groups)[number], sample: number) => {
    const pool = stories.filter(
      (_, index) => index % groups.length === groups.indexOf(group),
    );
    return pool[sample % pool.length]!;
  };
  const cancelReview = async (sample: number, reviewId: unknown) => {
    await run({
      type: "cancelReview",
      workItemId: pick("review", sample),
      reviewId: reviewId as string,
    });
  };
  const latestRevision = async (workItemId: string) =>
    (
      await db
        .select({ id: s.specificationRevision.id })
        .from(s.specificationRevision)
        .where(
          and(
            eq(s.specificationRevision.organizationId, organizationId),
            eq(s.specificationRevision.workItemId, workItemId),
          ),
        )
        .orderBy(desc(s.specificationRevision.number))
        .limit(1)
    )[0]!.id;
  const branchOf = async (workItemId: string, name: string) =>
    (
      await db
        .select({
          id: s.specificationBranch.id,
          headId: s.specificationBranch.headId,
        })
        .from(s.specificationBranch)
        .where(
          and(
            eq(s.specificationBranch.organizationId, organizationId),
            eq(s.specificationBranch.workItemId, workItemId),
            eq(s.specificationBranch.name, name),
          ),
        )
    )[0]!;
  const openThread = async (workItemId: string) => {
    const threadId = crypto.randomUUID();
    await run({
      type: "createThread",
      workItemId,
      baseRevisionId: await latestRevision(workItemId),
      threadId,
      messageId: crypto.randomUUID(),
      body: "What happens when the provider answers twice?",
      blocking: false,
      section: "",
    });
    return threadId;
  };
  let sequence = 0;
  const openBranch = async (workItemId: string) => {
    const branchId = crypto.randomUUID();
    const name = `benchmark-${tag}-${++sequence}`;
    await run({
      type: "createBranch",
      workItemId,
      baseRevisionId: await latestRevision(workItemId),
      branchId,
      name,
    });
    return { branchId, name };
  };
  const commitTo = async (
    workItemId: string,
    name: string,
  ): Promise<Command> => {
    const branch = await branchOf(workItemId, name);
    return {
      type: "commitBranch",
      workItemId,
      branchId: branch.id,
      baseCommitId: branch.headId,
      title: `Story: retry failed payments (${++sequence})`,
      content: `${description}\n\nAmendment ${sequence}.\n`,
      message: "Describe the retry window",
    };
  };
  // A channel to post in and a specification with an open live draft, made
  // the first time their scenarios run.
  let channelId: string | undefined;
  const channel = async () => {
    if (!channelId) {
      channelId = crypto.randomUUID();
      await run({
        type: "createChannel",
        channelId,
        kind: "public",
        name: `benchmark-${tag}-conversation`,
      });
    }
    return channelId;
  };
  let draft: { ref: DraftRef; sessionId: string } | undefined;
  const liveDraft = async () => {
    if (!draft) {
      const sessionId = crypto.randomUUID();
      await db.insert(s.session).values({
        id: sessionId,
        token: crypto.randomUUID(),
        userId: ownerId,
        expiresAt: new Date(Date.now() + 24 * 3_600_000),
        updatedAt: new Date(),
      });
      const workItemId = crypto.randomUUID();
      await run({
        type: "createWorkItem",
        projectId,
        workItemId,
        typeId: typeId("Story"),
        parentId: null,
        title: "Story with a live draft",
        description,
      });
      const opened = await run({ type: "openSpecificationDraft", workItemId });
      const { draftId, epoch } = opened.summary as {
        draftId: string;
        epoch: number;
      };
      draft = {
        ref: { organizationId, draftId, epoch, kind: "specification" },
        sessionId,
      };
      // The first edit beyond the saved cut marks the draft as changed, and
      // the service that stored it has the projection follow once. The
      // edits measured afterwards are the ones typing produces.
      const first = await appendDraftUpdates(
        db,
        draft.ref,
        [{ userId: ownerId, sessionId, update: edit("Retries reuse the id.") }],
        canEditSpecificationDraft,
      );
      if (first.becameDirty)
        await refreshSpecificationDraftProjection(db, organizationId, draftId);
    }
    return draft;
  };
  // One editor's keystrokes as a Yjs update.
  function edit(text: string) {
    const doc = new Y.Doc();
    try {
      const paragraph = new Y.XmlElement("paragraph");
      paragraph.insert(0, [new Y.XmlText(text)]);
      doc.getXmlFragment("default").insert(0, [paragraph]);
      return Y.encodeStateAsUpdate(doc);
    } finally {
      doc.destroy();
    }
  }
  const toggles = new Map<string, number>();
  const turn = (key: string) => {
    const next = (toggles.get(key) ?? 0) + 1;
    toggles.set(key, next);
    return next;
  };

  const scenarios: Scenario[] = [
    {
      name: "createWorkItem",
      command: () => createItem(crypto.randomUUID()),
    },
    {
      name: "updateWorkItem priority",
      command: (sample) => {
        const workItemId = pick("property", sample);
        return {
          type: "updateWorkItem",
          workItemId,
          priority: priorities[turn(`priority:${workItemId}`) % 4]!,
        };
      },
    },
    {
      name: "updateWorkItem status",
      command: (sample) => {
        const workItemId = pick("property", sample);
        return {
          type: "updateWorkItem",
          workItemId,
          statusId: statusId(
            turn(`status:${workItemId}`) % 2 ? "started" : "unstarted",
          ),
        };
      },
    },
    {
      name: "updateWorkItem parent",
      command: (sample) => {
        const workItemId = pick("property", sample);
        const parentId =
          epics[(epics.indexOf(parents.get(workItemId)!) + 1) % epics.length]!;
        parents.set(workItemId, parentId);
        return { type: "updateWorkItem", workItemId, parentId };
      },
    },
    {
      name: "updateWorkItem labels",
      command: (sample) => {
        const workItemId = pick("property", sample);
        return {
          type: "updateWorkItem",
          workItemId,
          labelIds: turn(`labels:${workItemId}`) % 2 ? [labelId] : [],
        };
      },
    },
    {
      name: "updateWorkItem assignee",
      command: (sample) => {
        const workItemId = pick("property", sample);
        return {
          type: "updateWorkItem",
          workItemId,
          assigneeId: turn(`assignee:${workItemId}`) % 2 ? reviewerId : null,
        };
      },
    },
    {
      name: "rankWorkItem",
      command: (sample) => ({
        type: "rankWorkItem",
        workItemId: pick("property", sample),
        afterId: pick("text", sample),
        beforeId: null,
      }),
    },
    {
      name: "updateSpecification",
      command: async (sample) => {
        const workItemId = pick("text", sample);
        return {
          type: "updateSpecification",
          workItemId,
          baseRevisionId: await latestRevision(workItemId),
          title: "Story: retry failed payments with idempotent keys",
          content: `${description}\n\nRevision note ${++sequence}.\n`,
          summary: "Clarify the retry window",
        };
      },
    },
    {
      // An edit of a specification a reviewer approved: the approval goes
      // stale. A second pending review keeps the item from becoming ready
      // (a ready specification cannot be edited).
      name: "updateSpecification stales approval",
      setup: async (sample) => {
        const workItemId = pick("stale", sample);
        const baseRevisionId = await latestRevision(workItemId);
        const reviewIds = [crypto.randomUUID(), crypto.randomUUID()];
        for (const [index, reviewId] of reviewIds.entries())
          await run({
            type: "requestReview",
            workItemId,
            baseRevisionId,
            reviewId,
            disciplineId: engineering,
            userId: index === 0 ? reviewerId : null,
            required: true,
          });
        await run(
          {
            type: "decideReview",
            workItemId,
            baseRevisionId,
            reviewId: reviewIds[0]!,
            decision: "approve",
          },
          "reviewer",
        );
        return reviewIds;
      },
      command: async (sample) => {
        const workItemId = pick("stale", sample);
        return {
          type: "updateSpecification",
          workItemId,
          baseRevisionId: await latestRevision(workItemId),
          title: "Story: retry failed payments with idempotent keys",
          content: `${description}\n\nRevision note ${++sequence}.\n`,
          summary: "Clarify the retry window",
        };
      },
      // The edit asks the reviewers again on the new revision: withdraw
      // those requests, so the next sample can make its own.
      cleanup: async (sample) => {
        const workItemId = pick("stale", sample);
        const open = await db
          .select({ id: s.review.id })
          .from(s.review)
          .where(
            and(
              eq(s.review.organizationId, organizationId),
              eq(s.review.workItemId, workItemId),
              eq(s.review.status, "requested"),
            ),
          );
        for (const review of open)
          await run({ type: "cancelReview", workItemId, reviewId: review.id });
      },
    },
    {
      name: "createThread",
      command: async (sample) => {
        const workItemId = pick("text", sample);
        return {
          type: "createThread",
          workItemId,
          baseRevisionId: await latestRevision(workItemId),
          threadId: crypto.randomUUID(),
          messageId: crypto.randomUUID(),
          body: "Which response wins when the provider answers twice?",
          blocking: false,
          section: "",
        };
      },
    },
    {
      name: "replyToThread",
      setup: (sample) => openThread(pick("text", sample)),
      command: (sample, threadId) => ({
        type: "replyToThread",
        workItemId: pick("text", sample),
        threadId: threadId as string,
        messageId: crypto.randomUUID(),
        body: "The first answer wins; the late one is recorded.",
      }),
    },
    {
      name: "setThreadState",
      setup: (sample) => openThread(pick("text", sample)),
      command: (sample, threadId) => ({
        type: "setThreadState",
        workItemId: pick("text", sample),
        threadId: threadId as string,
        resolved: true,
        blocking: false,
      }),
    },
    {
      name: "requestReview",
      setup: () => Promise.resolve(crypto.randomUUID()),
      command: async (sample, reviewId) => {
        const workItemId = pick("review", sample);
        return {
          type: "requestReview",
          workItemId,
          baseRevisionId: await latestRevision(workItemId),
          reviewId: reviewId as string,
          disciplineId: engineering,
          userId: null,
          required: true,
        };
      },
      // The same request twice on one revision is refused.
      cleanup: (sample, reviewId) => cancelReview(sample, reviewId),
    },
    {
      name: "decideReview",
      actor: "reviewer",
      // The approved review and a pending one from anyone in Engineering,
      // which keeps the approval from making the item ready.
      setup: async (sample) => {
        const workItemId = pick("review", sample);
        const baseRevisionId = await latestRevision(workItemId);
        const reviewIds = [crypto.randomUUID(), crypto.randomUUID()];
        for (const [index, reviewId] of reviewIds.entries())
          await run({
            type: "requestReview",
            workItemId,
            baseRevisionId,
            reviewId,
            disciplineId: engineering,
            userId: index === 0 ? reviewerId : null,
            required: true,
          });
        return reviewIds;
      },
      command: async (sample, reviewIds) => {
        const workItemId = pick("review", sample);
        return {
          type: "decideReview",
          workItemId,
          baseRevisionId: await latestRevision(workItemId),
          reviewId: (reviewIds as string[])[0]!,
          decision: "approve",
        };
      },
      cleanup: async (sample, reviewIds) => {
        for (const reviewId of reviewIds as string[])
          await cancelReview(sample, reviewId);
      },
    },
    {
      name: "addRelation",
      command: (sample) => ({
        type: "addRelation",
        workItemId: pick("relation", sample),
        relationId: crypto.randomUUID(),
        toId: pick("archive", sample),
        kind: "relates",
      }),
      cleanup: async (sample) => {
        const workItemId = pick("relation", sample);
        const [relation] = await db
          .select({ id: s.workItemRelation.id })
          .from(s.workItemRelation)
          .where(
            and(
              eq(s.workItemRelation.organizationId, organizationId),
              eq(s.workItemRelation.fromId, workItemId),
            ),
          );
        await run({
          type: "removeRelation",
          workItemId,
          relationId: relation!.id,
        });
      },
    },
    {
      name: "archiveWorkItem",
      command: (sample) => ({
        type: "archiveWorkItem",
        workItemId: pick("archive", sample),
        archived: true,
      }),
      cleanup: async (sample) => {
        await run({
          type: "archiveWorkItem",
          workItemId: pick("archive", sample),
          archived: false,
        });
      },
    },
    {
      name: "createBranch",
      command: async (sample) => {
        const workItemId = pick("branch", sample);
        return {
          type: "createBranch",
          workItemId,
          baseRevisionId: await latestRevision(workItemId),
          branchId: crypto.randomUUID(),
          name: `benchmark-${tag}-${++sequence}`,
        };
      },
    },
    {
      name: "commitBranch",
      setup: (sample) => openBranch(pick("branch", sample)),
      command: (sample, branch) =>
        commitTo(pick("branch", sample), (branch as { name: string }).name),
    },
    {
      name: "createPullRequest",
      setup: async (sample) => {
        const workItemId = pick("branch", sample);
        const branch = await openBranch(workItemId);
        await run(await commitTo(workItemId, branch.name));
        return branch;
      },
      command: async (sample, branch) => {
        const workItemId = pick("branch", sample);
        return {
          type: "createPullRequest",
          workItemId,
          pullRequestId: crypto.randomUUID(),
          sourceId: (branch as { branchId: string }).branchId,
          targetId: (await branchOf(workItemId, "main")).id,
          title: "Describe the retry window",
          description: "States how long a retry may reuse the transaction id.",
          draft: false,
        };
      },
    },
    {
      name: "createLabel",
      command: () => ({
        type: "createLabel",
        projectId,
        labelId: crypto.randomUUID(),
        name: `benchmark ${tag} ${++sequence}`,
        color: "green",
      }),
    },
    {
      // A project configuration command: its own path through the boundary.
      name: "updateStatus",
      command: () => ({
        type: "updateStatus",
        projectId,
        statusId: statusId("started"),
        name: turn("status-name") % 2 ? "Doing" : "In Progress",
      }),
    },
    {
      // Writes no `sync_entity` row: the fixed cost of the boundary.
      name: "createChannel",
      command: () => ({
        type: "createChannel",
        channelId: crypto.randomUUID(),
        kind: "public",
        name: `benchmark-${tag}-${++sequence}`,
      }),
    },
    {
      // The conversation writer of Lictory Channels, as the API calls it.
      name: "postMessage",
      setup: channel,
      write: (sample, prepared) =>
        db.transaction((tx) =>
          postMessage(
            tx,
            { userId: ownerId },
            {
              organizationId,
              channelId: prepared as string,
              messageId: crypto.randomUUID(),
              body: `The provider answered after the client timeout (${sample}).`,
            },
          ),
        ),
    },
    {
      // The live draft writer: one editor's update stored by one append.
      name: "appendDraftUpdates",
      setup: liveDraft,
      write: (sample, prepared) => {
        const { ref, sessionId } = prepared as NonNullable<typeof draft>;
        return appendDraftUpdates(
          db,
          ref,
          [
            {
              userId: ownerId,
              sessionId,
              update: edit(`Retries reuse the transaction id (${sample}).`),
            },
          ],
          canEditSpecificationDraft,
        );
      },
    },
    {
      // An agent claims a selected task: the claim, its lease and the move
      // to a started status (through the command boundary) in one writer.
      name: "claimItem",
      setup: async () => {
        const workItemId = crypto.randomUUID();
        await run({
          type: "createWorkItem",
          projectId,
          workItemId,
          typeId: typeId("Task"),
          parentId: null,
          title: "Task: reconcile late provider answers",
          description: "",
        });
        await run({
          type: "updateWorkItem",
          workItemId,
          statusId: statusByName("Todo"),
        });
        return workItemId;
      },
      write: (_sample, workItemId) =>
        claimItem(db, agent, {
          organizationId,
          workItemId: workItemId as string,
        }),
      cleanup: async (_sample, workItemId) => {
        const [claim] = await db
          .select({ id: s.workItemClaim.id })
          .from(s.workItemClaim)
          .where(
            and(
              eq(s.workItemClaim.organizationId, organizationId),
              eq(s.workItemClaim.workItemId, workItemId as string),
            ),
          );
        await releaseClaim(db, agent, {
          organizationId,
          claimId: claim!.id,
        });
        await run({
          type: "archiveWorkItem",
          workItemId: workItemId as string,
          archived: true,
        });
      },
    },
  ];

  return {
    organizationId,
    projectId,
    ownerId,
    run,
    scenarios,
    get size() {
      return epics.length + stories.length;
    },
    // Adds items until the project holds `size` of them.
    async grow(size: number, progress?: (items: number) => void) {
      while (epics.length + stories.length < size) {
        await run(createItem(crypto.randomUUID()));
        if ((epics.length + stories.length) % 250 === 0)
          progress?.(epics.length + stories.length);
      }
    },
    // One measured execution of a scenario: only the command itself is timed.
    async sample(
      scenario: Scenario,
      index: number,
      timed: (execute: () => Promise<unknown>) => Promise<void>,
    ) {
      const prepared = await scenario.setup?.(index);
      const command = await scenario.command?.(index, prepared);
      await timed(() =>
        command
          ? run(command, scenario.actor)
          : scenario.write!(index, prepared),
      );
      await scenario.cleanup?.(index, prepared);
    },
  };
}
