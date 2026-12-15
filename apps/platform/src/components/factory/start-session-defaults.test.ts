import assert from "node:assert/strict";
import { test } from "node:test";
import type { Claimability } from "@lictory/core/claims/claimability";
import type { CodeRepositoryEntity } from "@lictory/core/code/entities";
import type { AgentEntity } from "@lictory/core/factory/entities";
import {
  claimabilityNotice,
  defaultWorkItemPrompt,
  repositoryChoices,
  startableAgents,
} from "@lictory/platform/components/factory/start-session-defaults";

void test("defaultWorkItemPrompt matches the dispatcher phrasing and avoids double periods", () => {
  assert.equal(
    defaultWorkItemPrompt("PAY-142", "Partial refunds"),
    "Work on PAY-142: Partial refunds.",
  );
  assert.equal(
    defaultWorkItemPrompt("PAY-142", "  Partial refunds.  "),
    "Work on PAY-142: Partial refunds.",
  );
  assert.equal(defaultWorkItemPrompt("PAY-142", "   "), "Work on PAY-142.");
  assert.equal(
    defaultWorkItemPrompt(undefined, "Partial refunds"),
    "Work on Partial refunds.",
  );
  assert.equal(defaultWorkItemPrompt(undefined, "  "), "");
});

void test("claimabilityNotice stays silent when claimable or outside delivery and keeps blockers", () => {
  assert.equal(
    claimabilityNotice({
      claimable: true,
      stage: "claimable",
      reasons: [],
    }),
    null,
  );
  assert.equal(
    claimabilityNotice({
      claimable: false,
      stage: "outside",
      reasons: [],
    }),
    null,
  );
  assert.equal(
    claimabilityNotice({
      claimable: false,
      stage: "claimed",
      reasons: [{ code: "claimed", message: "Already claimed." }],
    }),
    "Already claimed by an agent.",
  );
  const blocked: Claimability = {
    claimable: false,
    stage: "blocked",
    reasons: [
      {
        code: "not_ready",
        message: "The specification is still draft.",
      },
    ],
  };
  assert.equal(
    claimabilityNotice(blocked),
    "Agents would not take it on their own: The specification is still draft.",
  );
});

void test("startableAgents keeps owned or shared runner and hosted agents that are active", () => {
  const agent = (overrides: Partial<AgentEntity>): AgentEntity =>
    ({
      id: "a1",
      kind: "runner",
      ownerId: "ada",
      shared: false,
      archivedAt: null,
      ...overrides,
    }) as AgentEntity;
  const list = [
    agent({ id: "mine-runner", kind: "runner", ownerId: "ada" }),
    agent({ id: "mine-hosted", kind: "hosted", ownerId: "ada" }),
    agent({ id: "shared", kind: "runner", ownerId: "ben", shared: true }),
    agent({ id: "private-other", kind: "runner", ownerId: "ben" }),
    agent({ id: "external", kind: "external", ownerId: "ada", shared: true }),
    agent({
      id: "archived",
      kind: "runner",
      ownerId: "ada",
      archivedAt: "2026-12-01T00:00:00Z",
    }),
  ];
  assert.deepEqual(
    startableAgents(list, "ada").map((a) => a.id),
    ["mine-runner", "mine-hosted", "shared"],
  );
});

void test("repositoryChoices scopes to a project and selects its default or the sole repository", () => {
  const repo = (
    id: string,
    overrides: Partial<CodeRepositoryEntity> = {},
  ): CodeRepositoryEntity =>
    ({
      id,
      fullName: `acme/${id}`,
      webUrl: `https://github.com/acme/${id}`,
      hostArchived: false,
      projectIds: [],
      defaultForProjectIds: [],
      ...overrides,
    }) as CodeRepositoryEntity;

  const r1 = repo("api", { projectIds: ["p1"] });
  const r2 = repo("web", {
    projectIds: ["p1"],
    defaultForProjectIds: ["p1"],
  });
  const archived = repo("old", { projectIds: ["p1"], hostArchived: true });

  const forProject = repositoryChoices([r1, r2, archived], "p1");
  assert.deepEqual(
    forProject.repositories.map((r) => r.id),
    ["api", "web"],
  );
  assert.equal(forProject.fallback?.id, "web");
  assert.equal(forProject.only, null);

  const sole = repositoryChoices([r1, archived], null);
  assert.equal(sole.only?.id, "api");
  assert.equal(sole.fallback, null);
});
