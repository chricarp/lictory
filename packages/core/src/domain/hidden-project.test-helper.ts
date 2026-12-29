import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { noEffects, type Principal } from "@lictory/core/capabilities/core";
import { invoke } from "@lictory/core/capabilities/registry";
import { writeCodeProjections } from "@lictory/core/code/projections";
import { seedOrganization } from "@lictory/core/domain/organization";
import { executeMutation, type Database } from "@lictory/core/domain/service";
import { recordUsage } from "@lictory/core/gateway/usage";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import { trackMembers } from "@lictory/core/factory/machines/members";
import { lockSession, projectSession } from "@lictory/core/factory/store";

// An organization with a project that exists only for its members, holding
// something of every kind. Whatever belongs to it says `mark` somewhere, so
// a surface that tells an outsider anything fails on the word, and every id
// it was given is in `ids`.
//
// - Ada, an administrator of the organization, made the project; Cleo is in
//   it.
// - Olga owns the organization and Ben is a member: neither is in the
//   project, so for them it does not exist.
// - PAY is open to the organization, and its items are related to hidden ones.

export const mark = "Heliotrope";
export const hiddenKey = "HELIO";
export const names = [mark, mark.toLowerCase(), hiddenKey, "helio"];

export async function person(db: Database, name: string) {
  const id = crypto.randomUUID();
  await db.insert(s.user).values({
    id,
    name,
    email: `${name.toLowerCase()}-${id}@example.test`,
    handle: `${name.toLowerCase()}_${id.slice(0, 8)}`,
  });
  return id;
}

export type HiddenProject = Awaited<ReturnType<typeof hiddenProject>>;

export async function hiddenProject(db: Database) {
  const [ada, cleo, olga, ben] = (await Promise.all(
    ["Ada", "Cleo", "Olga", "Ben"].map((name) => person(db, name)),
  )) as [string, string, string, string];
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Fjord",
    slug: `fjord-${organizationId.slice(0, 8)}`,
    createdAt: new Date(),
  });
  for (const [userId, role] of [
    [olga, "owner"],
    [ada, "admin"],
    [cleo, "member"],
    [ben, "member"],
  ] as const)
    await db.insert(s.member).values({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role,
      createdAt: new Date(),
    });
  await seedOrganization(db, organizationId);

  const as =
    (principal: Principal, on: Database = db) =>
    async <T = Record<string, unknown>>(
      name: string,
      input: Record<string, unknown> = {},
    ) =>
      (await invoke({ db: on, principal, effects: noEffects }, name, {
        organizationId,
        ...input,
      })) as T;
  const web = (userId: string, on?: Database) =>
    as({ userId, surface: "web" }, on);
  const run = web(ada);

  // The open project.
  const open = { projectId: crypto.randomUUID(), itemId: crypto.randomUUID() };
  await run("createProject", {
    projectId: open.projectId,
    name: "Payments",
    key: "PAY",
    visibility: "organization",
  });
  // Olga works in the open project.
  for (const [userId, role] of [
    [olga, "admin"],
    [ben, "member"],
    [cleo, "member"],
  ])
    await run("setProjectMember", {
      projectId: open.projectId,
      userId,
      role,
    });
  const workspace = await run<{
    types: { id: string; name: string }[];
  }>("getWorkspace");
  const storyTypeId = workspace.types.find((t) => t.name === "Story")!.id;
  await run("createWorkItem", {
    projectId: open.projectId,
    workItemId: open.itemId,
    typeId: storyTypeId,
    parentId: null,
    title: "Refund retries",
  });

  // The hidden one.
  const ids: Record<string, string> = {};
  const id = (name: string) => (ids[name] = crypto.randomUUID());
  const projectId = id("projectId");
  await run("createProject", {
    projectId,
    name: mark,
    key: hiddenKey,
    description: `${mark} is a secret`,
  });
  await run("setProjectMember", { projectId, userId: cleo, role: "member" });
  const disciplineOf = async () =>
    (
      await db
        .select()
        .from(s.discipline)
        .where(
          and(
            eq(s.discipline.organizationId, organizationId),
            eq(s.discipline.projectId, projectId),
          ),
        )
    )[0]!.id;
  ids.disciplineId = await disciplineOf();
  await run("setDisciplineMember", {
    projectId,
    disciplineId: ids.disciplineId,
    userId: cleo,
    member: true,
  });
  await run("createTeam", {
    projectId,
    teamId: id("teamId"),
    name: `${mark} team`,
  });
  await run("setTeamMembership", {
    projectId,
    teamId: ids.teamId,
    userId: cleo,
    member: true,
  });
  await run("createLabel", {
    projectId,
    labelId: id("labelId"),
    name: `${mark} label`,
    color: "blue",
  });
  await run("createMilestone", {
    projectId,
    milestoneId: id("milestoneId"),
    name: `${mark} milestone`,
    targetDate: null,
  });
  await run("createIteration", {
    projectId,
    iterationId: id("iterationId"),
    name: `${mark} sprint`,
    goal: `${mark} goal`,
    startsAt: "2026-12-01",
    endsAt: "2026-12-14",
  });
  await run("createWorkItem", {
    projectId,
    workItemId: id("workItemId"),
    typeId: storyTypeId,
    parentId: null,
    title: `${mark} story`,
    description: `## Why\n\n${mark} text`,
    assigneeId: cleo,
  });
  await run("addRelation", {
    workItemId: ids.workItemId,
    relationId: id("relationId"),
    toId: open.itemId,
    kind: "blocks",
  });
  const read = async () =>
    (
      await run<{
        item: { currentRevisionId?: string; latestRevisionId?: string };
      }>("getWorkItem", { workItemId: ids.workItemId })
    ).item;
  const revision = async () =>
    (
      await db
        .select({ id: s.specificationRevision.id })
        .from(s.specificationRevision)
        .where(eq(s.specificationRevision.workItemId, ids.workItemId!))
    ).at(-1)!.id;
  await read();
  ids.revisionId = await revision();
  await run("createThread", {
    workItemId: ids.workItemId,
    baseRevisionId: ids.revisionId,
    threadId: id("threadId"),
    messageId: id("messageId"),
    body: `${mark} question for @cleo`,
    blocking: true,
    section: "Why",
  });
  await run("recordDecision", {
    workItemId: ids.workItemId,
    baseRevisionId: ids.revisionId,
    decisionId: id("decisionId"),
    title: `${mark} decision`,
    body: `${mark} because`,
  });
  await run("requestReview", {
    workItemId: ids.workItemId,
    baseRevisionId: ids.revisionId,
    reviewId: id("reviewId"),
    disciplineId: ids.disciplineId,
    userId: cleo,
    required: true,
  });
  await run("createSuggestion", {
    workItemId: ids.workItemId,
    baseRevisionId: ids.revisionId,
    suggestionId: id("suggestionId"),
    title: `${mark} suggestion`,
    replacement: `${mark} replacement`,
    rationale: `${mark} rationale`,
    open: true,
  });
  await run("createBranch", {
    workItemId: ids.workItemId,
    baseRevisionId: ids.revisionId,
    branchId: id("branchId"),
    name: "heliotrope-branch",
  });
  await run("saveView", {
    viewId: id("viewId"),
    projectId,
    name: `${mark} view`,
    query: "q=heliotrope",
  });
  await run("setViewShared", { viewId: ids.viewId, shared: true });
  await run("createIntelligenceContext", {
    target: { scope: "project", projectId },
    title: `${mark} context`,
    content: `${mark} background`,
  });

  // Knowledge.
  await run("createSpace", {
    spaceId: id("spaceId"),
    name: `${mark} space`,
    slug: "heliotrope-space",
    home: { projectId },
  });
  await run("createPage", {
    spaceId: ids.spaceId,
    pageId: id("pageId"),
    title: `${mark} page`,
  });
  await run("createPageThread", {
    pageId: ids.pageId,
    threadId: id("pageThreadId"),
    messageId: id("pageMessageId"),
    anchor: { v: 1, kind: "page" },
    body: `${mark} comment`,
  });
  await run("proposePageChange", {
    pageId: ids.pageId,
    branchId: id("pageBranchId"),
    pullRequestId: id("pagePullRequestId"),
    title: `${mark} change`,
    markdown: `${mark} proposed`,
    message: "Propose",
  });
  await run("requestPageReview", {
    pullRequestId: ids.pagePullRequestId,
    userId: cleo,
    required: true,
  });
  const heads = await db
    .select({ id: s.pageBranch.id, head: s.pageBranch.headCommitId })
    .from(s.pageBranch)
    .where(eq(s.pageBranch.pageId, ids.pageId!));
  const headOf = (branch: boolean) =>
    heads.find((b) => (b.id === ids.pageBranchId) === branch)!.head;
  await web(cleo)("decidePagePullRequest", {
    pullRequestId: ids.pagePullRequestId,
    decision: "approve",
    inspectedSourceHead: headOf(true),
    inspectedTargetHead: headOf(false),
  });
  await run("linkContextPage", {
    projectId,
    linkId: id("contextLinkId"),
    pageId: ids.pageId,
  });
  await run("attachPage", {
    workItemId: ids.workItemId,
    attachmentId: id("attachmentId"),
    pageId: ids.pageId,
    purpose: "background",
  });
  // A page everyone reads, attached to the hidden item.
  const openSpaceId = crypto.randomUUID();
  const openPageId = crypto.randomUUID();
  await run("createSpace", {
    spaceId: openSpaceId,
    name: "Handbook",
    slug: "handbook",
  });
  await run("createPage", {
    spaceId: openSpaceId,
    pageId: openPageId,
    title: "Refund policy",
  });
  await run("attachPage", {
    workItemId: ids.workItemId,
    attachmentId: id("openAttachmentId"),
    pageId: openPageId,
    purpose: "background",
  });

  // Conversations.
  await run("createChannel", {
    channelId: id("channelId"),
    kind: "public",
    name: "heliotrope-talk",
    topic: `${mark} talk`,
    home: { projectId },
  });
  const posted = await run<{ messageId: string }>("postChannelMessage", {
    channelId: ids.channelId,
    body: `${mark} hello`,
  });
  ids.channelMessageId = posted.messageId;
  await executeMutation(
    db,
    { userId: cleo },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId,
      command: { type: "joinChannel", channelId: ids.channelId! },
    },
  );
  const replied = await web(cleo)<{ messageId: string }>("replyInThread", {
    channelId: ids.channelId,
    threadRootId: posted.messageId,
    body: `${mark} reply`,
  });
  ids.channelReplyId = replied.messageId;
  await web(cleo)("reactToChannelMessage", {
    channelId: ids.channelId,
    messageId: posted.messageId,
    emoji: "👍",
  });
  // Ben was in the channel while the project was open to everyone.
  await db.insert(s.channelMember).values({
    id: id("channelMemberId"),
    organizationId,
    channelId: ids.channelId!,
    memberKind: "user",
    userId: ben,
  });
  await db.insert(s.channelExternalLink).values({
    id: id("channelLinkId"),
    organizationId,
    channelId: ids.channelId!,
    source: "slack",
    externalId: "C0123456789",
    externalName: `#${mark}`,
    linkedById: ada,
  });
  await db.insert(s.channelMirror).values({
    id: id("channelMirrorId"),
    organizationId,
    channelId: ids.channelId!,
    messageId: posted.messageId,
    linkId: ids.channelLinkId!,
    target: "message",
    failedAt: new Date(),
    lastError: `${mark} failed`,
  });
  // A public conversation of the organization, one message of which became
  // work in the hidden project.
  const generalId = crypto.randomUUID();
  await run("createChannel", {
    channelId: generalId,
    kind: "public",
    name: "general",
  });
  const said = await run<{ messageId: string }>("postChannelMessage", {
    channelId: generalId,
    body: "Refunds fail on retry",
  });
  const promoted = await run<{ workItemId: string }>(
    "promoteMessageToProposal",
    {
      channelId: generalId,
      messageId: said.messageId,
      projectId,
      title: `${mark} from talk`,
    },
  );
  ids.promotedItemId = promoted.workItemId;

  // Agents and their work.
  await run("createAgent", {
    agentId: id("agentId"),
    kind: "external",
    name: `${mark} bot`,
    handle: "heliotrope_bot",
    description: `Works on ${mark}`,
    access: "write",
    homeProjectId: projectId,
    projectIds: [projectId],
    shared: true,
  });
  // Works in both projects, so everyone knows it, but not all it does.
  const sharedAgentId = crypto.randomUUID();
  await run("createAgent", {
    agentId: sharedAgentId,
    kind: "runner",
    harness: "claude-code",
    name: "Forge",
    handle: "forge",
    access: "write",
    projectIds: [open.projectId, projectId],
    shared: true,
  });
  // Ben's own: its owner is offered what an agent can be given.
  const bensAgentId = crypto.randomUUID();
  await web(ben)("createAgent", {
    agentId: bensAgentId,
    kind: "runner",
    harness: "claude-code",
    name: "Scout",
    handle: "scout",
    access: "write",
    shared: false,
  });
  await db.insert(s.agentSession).values({
    id: id("sessionId"),
    organizationId,
    agentId: sharedAgentId,
    requestedById: ada,
    title: `${mark} session`,
    prompt: `Work on ${mark}`,
    projectId,
    workItemId: ids.workItemId,
    status: "running",
    resultSummary: `${mark} result`,
    eventSequence: 1,
  });
  await db.insert(s.agentSessionEvent).values({
    organizationId,
    sessionId: ids.sessionId!,
    memberId: "helper",
    sequence: 1,
    type: "message",
    data: { text: `${mark} step` },
  });
  await run("createResponsibility", {
    agentId: sharedAgentId,
    responsibilityId: id("responsibilityId"),
    title: `${mark} rounds`,
    task: `Look after ${mark}`,
    trigger: {
      kind: "schedule",
      cadence: "weekly",
      dayOfWeek: 1,
      at: "09:00",
      timezone: "Europe/Rome",
    },
    projectId,
    reportChannelId: ids.channelId,
  });
  await db.transaction((tx) =>
    recordUsage(tx, {
      id: id("usageRecordId"),
      organizationId,
      projectId,
      agentId: ids.agentId!,
      sessionId: ids.sessionId!,
      attemptId: null,
      connectionId: null,
      requestedById: ada,
      model: "model",
      source: "gateway",
      inputTokens: 10,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 10,
      costMicroUsd: 1_000_000,
      atMostMicroUsd: 0,
      estimated: false,
    }),
  );
  await db.insert(s.connector).values({
    id: id("connectorId"),
    organizationId,
    name: `${mark} tracker`,
    key: "heliotrope",
    url: "https://mcp.example.test/heliotrope",
    projectIds: [projectId],
    createdById: ada,
  });
  await run("addAgentMemoryNote", {
    agentId: ids.agentId,
    content: `${mark} note`,
    noteId: id("noteId"),
  });
  await run("setBudget", {
    projectId,
    period: "month",
    limitUsd: 100,
  });
  // An agent holds work there.
  const statuses = await db
    .select()
    .from(s.workflowStatus)
    .where(eq(s.workflowStatus.projectId, projectId));
  await run("createWorkItem", {
    projectId,
    workItemId: id("taskId"),
    statusId: statuses.find((each) => each.category === "unstarted")!.id,
    typeId: workspace.types.find((t) => t.name === "Task")!.id,
    parentId: null,
    title: `${mark} task`,
  });
  await as({
    userId: ada,
    surface: "mcp",
    access: "write",
    agent: {
      id: ids.agentId!,
      organizationId,
      name: `${mark} bot`,
      handle: "heliotrope_bot",
      access: "write",
      projectIds: [projectId],
      sessionId: null,
    },
  })("claimItem", { workItemId: ids.taskId });

  await db.transaction(async (tx) => {
    const session = await lockSession(tx, organizationId, ids.sessionId!);
    assert.ok(session);
    await projectSession(tx, session);
    await trackMembers(tx, session, [
      {
        id: "helper",
        parentId: null,
        name: `${mark} helper`,
        kind: "lead",
        codingTool: "claude-code",
        model: null,
        task: `${mark} work`,
        status: "working",
        startedAt: new Date().toISOString(),
        endedAt: null,
        tokens: null,
        isolated: false,
        canStop: false,
        canMessage: false,
      },
    ]);
  });

  // Ada's agent at work in the open project.
  const openSessionId = crypto.randomUUID();
  await db.insert(s.agentSession).values({
    id: openSessionId,
    organizationId,
    agentId: sharedAgentId,
    requestedById: ada,
    title: "Refund session",
    prompt: "Work on refunds",
    projectId: open.projectId,
    workItemId: open.itemId,
    status: "running",
  });
  const openSession: Principal = {
    userId: ada,
    surface: "mcp",
    access: "write",
    agent: {
      id: sharedAgentId,
      organizationId,
      name: "Forge",
      handle: "forge",
      access: "write",
      projectIds: [open.projectId, projectId],
      sessionId: openSessionId,
    },
  };

  // Code.
  const connectionId = crypto.randomUUID();
  await db.insert(s.codeConnection).values({
    id: connectionId,
    organizationId,
    provider: "github",
    name: "GitHub",
    baseUrl: "https://api.github.com",
    authKind: "token",
    accountLabel: "lictory-bot",
    encryptedCredential: "x",
    encryptedWebhookSecret: "x",
    lastVerifiedAt: new Date(),
    createdById: ada,
  });
  const repository = async (repositoryId: string, fullName: string) => {
    await db.insert(s.codeRepository).values({
      id: repositoryId,
      organizationId,
      connectionId,
      externalId: repositoryId,
      fullName,
      defaultBranch: "main",
      webUrl: `https://github.test/${fullName}`,
      cloneUrl: `https://github.test/${fullName}.git`,
      visibility: "private",
    });
    return repositoryId;
  };
  const pullRequest = async (
    pullRequestId: string,
    repositoryId: string,
    number: number,
    title: string,
  ) => {
    await db.insert(s.codePullRequest).values({
      id: pullRequestId,
      organizationId,
      repositoryId,
      externalId: `pr-${number}`,
      number,
      title,
      state: "open",
      headBranch: title.toLowerCase().replaceAll(" ", "-"),
      headSha: "a".repeat(40),
      baseBranch: "main",
      webUrl: `https://github.test/pull/${number}`,
      hostCreatedAt: new Date(),
      hostUpdatedAt: new Date(),
    });
    return pullRequestId;
  };
  // One repository serves only the hidden project, the other both.
  await repository(id("repositoryId"), "fjord/heliotrope");
  const sharedRepositoryId = await repository(
    crypto.randomUUID(),
    "fjord/platform",
  );
  await db.insert(s.codeRepositoryProject).values(
    [
      [ids.repositoryId!, projectId],
      [sharedRepositoryId, projectId],
      [sharedRepositoryId, open.projectId],
    ].map(([repositoryId, servedId]) => ({
      organizationId,
      repositoryId: repositoryId!,
      projectId: servedId!,
      linkedById: ada,
    })),
  );
  await pullRequest(
    id("pullRequestId"),
    ids.repositoryId!,
    11,
    `${mark} change`,
  );
  // In the repository both use, on a hidden item.
  await pullRequest(
    id("sharedPullRequestId"),
    sharedRepositoryId,
    12,
    `${mark} shared change`,
  );
  const openPullRequestId = await pullRequest(
    crypto.randomUUID(),
    sharedRepositoryId,
    13,
    "Refund change",
  );
  // Everyone reads this one, opened and reviewed by the hidden project's
  // agent.
  await db
    .update(s.codePullRequest)
    .set({
      agentId: ids.agentId!,
      agentSessionId: ids.sessionId!,
      openedVia: `${mark} bot`,
      mergedVia: `${mark} bot`,
    })
    .where(eq(s.codePullRequest.id, openPullRequestId));
  await db.insert(s.codeReview).values({
    id: crypto.randomUUID(),
    organizationId,
    pullRequestId: openPullRequestId,
    headSha: "a".repeat(40),
    decision: "approve",
    body: "",
    reviewerId: ada,
    agentName: `${mark} bot`,
    agentId: ids.agentId!,
    agentSessionId: ids.sessionId!,
  });
  await db.insert(s.codeWrite).values({
    id: id("codeMergeId"),
    organizationId,
    connectionId,
    repositoryId: sharedRepositoryId,
    kind: "merge",
    payload: {},
    pullRequestId: openPullRequestId,
    requestedById: ada,
    performedVia: `${mark} bot`,
    agentId: ids.agentId!,
    agentSessionId: ids.sessionId!,
    idempotencyKey: ids.codeMergeId!,
    fingerprint: "x",
    status: "succeeded",
  });
  await db.insert(s.codeWorkLink).values(
    [
      [ids.pullRequestId!, ids.repositoryId!, projectId, ids.workItemId!],
      [
        ids.sharedPullRequestId!,
        sharedRepositoryId,
        projectId,
        ids.workItemId!,
      ],
      [openPullRequestId, sharedRepositoryId, open.projectId, open.itemId],
      // And one the open project's item shares with the hidden one.
      [openPullRequestId, sharedRepositoryId, projectId, ids.workItemId!],
    ].map(([targetId, repositoryId, linkedProjectId, workItemId]) => ({
      organizationId,
      workItemId: workItemId!,
      projectId: linkedProjectId!,
      repositoryId: repositoryId!,
      target: "pull_request" as const,
      targetId: targetId!,
      source: "manual" as const,
      createdById: ada,
    })),
  );
  await db.insert(s.codeBranch).values({
    id: id("codeBranchId"),
    organizationId,
    repositoryId: sharedRepositoryId,
    name: "helio-1-branch",
  });
  await db.insert(s.codeWorkLink).values({
    organizationId,
    workItemId: ids.workItemId!,
    projectId,
    repositoryId: sharedRepositoryId,
    target: "branch",
    targetId: ids.codeBranchId!,
    source: "manual",
    createdById: ada,
  });
  await db.insert(s.codeIssue).values({
    id: id("codeIssueId"),
    organizationId,
    repositoryId: ids.repositoryId!,
    externalId: "issue-1",
    number: 1,
    title: `${mark} issue`,
    state: "open",
    webUrl: "https://github.test/issues/1",
    hostCreatedAt: new Date(),
    hostUpdatedAt: new Date(),
  });
  await db.insert(s.codeWrite).values({
    id: id("codeWriteId"),
    organizationId,
    connectionId,
    repositoryId: sharedRepositoryId,
    kind: "comment",
    payload: { body: `${mark} comment` },
    workItemId: ids.workItemId!,
    pullRequestId: ids.sharedPullRequestId!,
    requestedById: ada,
    idempotencyKey: ids.codeWriteId!,
    fingerprint: "x",
    status: "failed",
    lastError: `${mark} refused`,
  });
  await db.transaction((tx) =>
    writeCodeProjections(tx, organizationId, {
      connectionIds: [connectionId],
      repositoryIds: [ids.repositoryId!, sharedRepositoryId],
      pullRequestIds: [
        ids.pullRequestId!,
        ids.sharedPullRequestId!,
        openPullRequestId,
      ],
      issueIds: [ids.codeIssueId!],
      writeIds: [ids.codeWriteId!],
    }),
  );
  return {
    ada,
    cleo,
    olga,
    ben,
    organizationId,
    storyTypeId,
    projectId,
    ids,
    openSession,
    bensAgentId,
    open: {
      ...open,
      spaceId: openSpaceId,
      pageId: openPageId,
      channelId: generalId,
      messageId: said.messageId,
      agentId: sharedAgentId,
      repositoryId: sharedRepositoryId,
      pullRequestId: openPullRequestId,
    },
    as,
    web,
  };
}

// What in this output only the project's members may know: its ids and its
// name, wherever they are. `asked`: what the caller itself wrote, which an
// answer may repeat.
export function traces(
  hidden: HiddenProject,
  output: unknown,
  asked: readonly string[] = [],
) {
  let text = JSON.stringify(output) ?? "";
  for (const word of asked) text = text.replaceAll(word, "");
  return [
    ...Object.entries(hidden.ids)
      .filter(([, id]) => text.includes(id))
      .map(([name]) => name),
    ...names.filter((word) => text.includes(word)),
  ];
}
