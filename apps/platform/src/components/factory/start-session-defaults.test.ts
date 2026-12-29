import assert from "node:assert/strict";
import { test } from "node:test";
import type { Claimability } from "@lictory/core/claims/claimability";
import type { CodeRepositoryEntity } from "@lictory/core/code/entities";
import type { Directory } from "@lictory/core/contracts/protocol";
import type { AgentEntity } from "@lictory/core/factory/entities";
import {
  chosenRepository,
  claimabilityNotice,
  DEFAULT,
  OTHER,
  repositoryChoices,
  startableAgents,
  wordsOf,
} from "@lictory/platform/components/factory/start-session-defaults";

void test("starting again brings back a person's words, not the line that names the item", () => {
  assert.equal(wordsOf("Work on PAY-142: Partial refunds.", "PAY-142"), "");
  assert.equal(
    wordsOf("Work on PAY-14: Refunds.", "PAY-142"),
    "Work on PAY-14: Refunds.",
  );
  assert.equal(
    wordsOf(
      "Keep the old route.\n\n[plan.txt](/api/factory/sessions/s1/files/f1)",
      "PAY-142",
    ),
    "Keep the old route.",
  );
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
  // A members-only project offers its members' agents, and those of other
  // members-only projects nowhere else.
  const directory = {
    projects: [
      { id: "closed", visibility: "members" },
      { id: "other", visibility: "members" },
    ] as Directory["projects"],
    projectMembers: [
      { projectId: "closed", userId: "ada", role: "member" },
    ] as Directory["projectMembers"],
    members: [{ id: "ada" }, { id: "ben" }] as Directory["members"],
  };
  const elsewhere = agent({ id: "elsewhere", projectIds: ["other"] });
  assert.deepEqual(
    startableAgents([...list, elsewhere], "ada", {
      directory,
      projectId: "closed",
    }).map((a) => a.id),
    ["mine-runner", "mine-hosted"],
  );
});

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

void test("repositoryChoices scopes to a project and selects its default or the sole repository", () => {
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

void test("a typed address is used whether or not a repository is linked", () => {
  const address = " https://git.example.test/acme/api.git ";
  const nothing = repositoryChoices([], "p1");
  assert.deepEqual(chosenRepository(nothing, false, null, address), {
    choice: OTHER,
    url: address.trim(),
    none: false,
  });
  assert.equal(chosenRepository(nothing, false, null, " ").none, true);

  const choices = repositoryChoices(
    [repo("api", { projectIds: ["p1"] }), repo("web", { projectIds: ["p1"] })],
    "p1",
  );
  assert.equal(
    chosenRepository(choices, true, OTHER, address).url,
    address.trim(),
  );
  // An address typed before another entry was picked is not sent.
  assert.deepEqual(chosenRepository(choices, true, null, address), {
    choice: DEFAULT,
    url: "",
    none: false,
  });
  assert.equal(
    chosenRepository(choices, true, "web", address).url,
    "https://github.com/acme/web",
  );
  // Picked for another project: this one's default.
  assert.equal(chosenRepository(choices, true, "gone", "").choice, DEFAULT);
  // Linked, but none serves this project.
  const unserved = repositoryChoices([repo("api")], "p1");
  assert.equal(chosenRepository(unserved, true, null, "").none, true);
});
