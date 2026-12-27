import assert from "node:assert/strict";
import { test } from "node:test";
import type { CodeRepositoryEntity } from "@lictory/core/code/entities";
import type { AgentEntity, RunnerEntity } from "@lictory/core/factory/entities";
import { taskChoices } from "@lictory/platform/components/factory/task-choices";

const me = "ada";
const at = "2026-01-05T09:00:00.000Z";
const agent = (
  id: string,
  overrides: Partial<AgentEntity> = {},
): AgentEntity => ({
  type: "agent",
  id,
  handle: id,
  name: id,
  description: "",
  role: "",
  homeProjectId: null,
  homeTeamId: null,
  avatar: null,
  ownerId: me,
  kind: "runner",
  harness: "claude-code",
  model: null,
  modelConnectionId: null,
  way: "solo",
  mayStartTasks: false,
  crew: [],
  toolOptions: {},
  runtimeMode: "full-access",
  instructions: "",
  steeringVersion: 0,
  access: "write",
  projectIds: null,
  shared: true,
  defaultRunnerId: null,
  maxWorkMinutes: 60,
  maxConcurrentSessions: 1,
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
  ...overrides,
});
const repository = (
  id: string,
  projectIds: string[],
): CodeRepositoryEntity => ({
  type: "codeRepository",
  id,
  organizationId: "org",
  connectionId: "connection",
  provider: "github",
  fullName: `acme/${id}`,
  defaultBranch: "main",
  webUrl: `https://github.com/acme/${id}`,
  visibility: "private",
  hostArchived: false,
  projectIds,
  defaultForProjectIds: [],
  lastSyncedAt: null,
  lastSyncError: null,
});
const machine: RunnerEntity = {
  type: "runner",
  id: "m",
  name: "build-1",
  hosted: false,
  personal: false,
  ownerId: null,
  prefix: "lrn_1",
  os: "linux",
  arch: "x64",
  version: "1.0.0",
  hostname: "build-1",
  harnesses: [],
  labels: [],
  maxSessions: 1,
  isolation: "host",
  lastSeenAt: null,
  lastError: null,
  machine: null,
  registeredAt: at,
  revokedAt: null,
};
const project = (id: string) => ({ id, name: id, archivedAt: null });

const base = {
  agents: [agent("dev")],
  runners: [machine],
  repositories: [repository("web", ["p1"])],
  projects: [project("p1")],
  userId: me,
  hosted: false,
  picked: {},
  last: {},
  contextProjectId: undefined,
};

void test("the only agent, repository and project are chosen without asking", () => {
  const choices = taskChoices(base);
  assert.equal(choices.agent?.id, "dev");
  assert.equal(choices.repository?.id, "web");
  assert.equal(choices.project?.id, "p1");
  assert.equal(choices.missing, null);
});

void test("what is missing is said one at a time, in the order it is set up", () => {
  const missing = (overrides: Partial<typeof base>) =>
    taskChoices({ ...base, ...overrides }).missing;
  assert.equal(
    missing({ runners: [], repositories: [], agents: [] }),
    "machine",
  );
  assert.equal(missing({ repositories: [], agents: [] }), "repository");
  assert.equal(missing({ agents: [] }), "agent");
  // A repository no project uses is not connected yet.
  assert.equal(
    missing({ repositories: [repository("web", [])] }),
    "repository",
  );
});

void test("the last choice is offered again, and a pick wins over it", () => {
  const two = {
    ...base,
    agents: [agent("dev"), agent("ops")],
    repositories: [repository("api", ["p1"]), repository("web", ["p1", "p2"])],
    projects: [project("p1"), project("p2")],
    last: { agentId: "ops", repositoryId: "web", projectId: "p2" },
  };
  const last = taskChoices(two);
  assert.equal(last.agent?.id, "ops");
  assert.equal(last.repository?.id, "web");
  assert.equal(last.project?.id, "p2");
  const picked = taskChoices({ ...two, picked: { repositoryId: "api" } });
  assert.equal(picked.repository?.id, "api");
  // Only a repository that serves several projects leaves one to choose.
  assert.deepEqual(
    picked.projects.map((p) => p.id),
    ["p1"],
  );
});

void test("the project on the page decides before the last choice", () => {
  const choices = taskChoices({
    ...base,
    agents: [agent("sample", { projectIds: ["p1"] }), agent("dev")],
    repositories: [repository("api", ["p1"]), repository("web", ["p2"])],
    projects: [project("p1"), project("p2")],
    last: { agentId: "sample", repositoryId: "api", projectId: "p1" },
    contextProjectId: "p2",
  });
  assert.equal(choices.agent?.id, "dev");
  assert.equal(choices.repository?.id, "web");
  assert.equal(choices.project?.id, "p2");
});

void test("an agent limited to some projects works only in their repositories", () => {
  const choices = taskChoices({
    ...base,
    agents: [agent("dev", { projectIds: ["p2"] })],
    repositories: [repository("api", ["p1"]), repository("web", ["p2"])],
    projects: [project("p1"), project("p2")],
  });
  assert.deepEqual(
    choices.repositories.map((r) => r.id),
    ["web"],
  );
  assert.equal(choices.project?.id, "p2");
});
