import assert from "node:assert/strict";
import { test } from "node:test";
import {
  setupSteps,
  type SetupFacts,
} from "@lictory/platform/components/shell/home/setup";

const empty: SetupFacts = {
  parts: { work: true, factory: true },
  project: { key: "PAY" },
  workItems: 0,
  reviewed: 0,
  finished: 0,
  built: 0,
  codeConnections: [],
  repositories: 0,
  runners: [],
  agents: [],
  members: 1,
  invited: 0,
};
const factoryOnly = { ...empty, parts: { work: false, factory: true } };
const workOnly = { ...empty, parts: { work: true, factory: false } };
const machine = { lastSeenAt: "2026-11-24T10:00:00Z", revokedAt: null };
const ready = {
  codeConnections: [{ status: "active" }],
  repositories: 1,
  runners: [machine],
  agents: [{ archivedAt: null, kind: "runner" }],
};

const step = (facts: SetupFacts, id: string, admin = true) =>
  setupSteps(facts, "acme", admin).steps.find((s) => s.id === id)!;
const ids = (facts: SetupFacts) =>
  setupSteps(facts, "acme", true).steps.map((s) => s.id);

void test("the steps are those of the parts the organization uses", () => {
  assert.deepEqual(ids(factoryOnly), ["machine", "code", "agent", "value"]);
  assert.deepEqual(ids(workOnly), ["proposal", "team", "value"]);
  assert.deepEqual(ids(empty), [
    "proposal",
    "team",
    "machine",
    "code",
    "agent",
    "value",
  ]);
  assert.equal(setupSteps(empty, "acme", true).done, 0);
});

void test("each step is done by the data it sets up", () => {
  const code = { codeConnections: [{ status: "active" }] };
  // A host without a repository in a project gives agents nothing to do.
  assert.equal(step({ ...empty, ...code }, "code").done, false);
  assert.equal(step({ ...empty, ...code, repositories: 1 }, "code").done, true);
  // A connection whose credentials stopped working is not set up.
  assert.equal(
    step(
      { ...empty, codeConnections: [{ status: "invalid" }], repositories: 1 },
      "code",
    ).done,
    false,
  );
  const agent = (archivedAt: string | null, kind = "runner") =>
    step({ ...empty, agents: [{ archivedAt, kind }] }, "agent").done;
  assert.equal(agent(null), true);
  assert.equal(agent("2026-11-24"), false);
  // An agent that works inside Lictory writes no code.
  assert.equal(agent(null, "hosted"), false);
  assert.equal(step({ ...empty, members: 2 }, "team").done, true);
  assert.equal(step({ ...empty, workItems: 1 }, "proposal").done, true);
});

void test("a machine counts once it has connected, and Lictory's own never does", () => {
  const done = (runners: SetupFacts["runners"]) =>
    step({ ...empty, runners }, "machine").done;
  assert.equal(done([machine]), true);
  assert.equal(done([{ ...machine, hosted: true }]), false);
  assert.equal(done([{ ...machine, lastSeenAt: null }]), false);
  assert.equal(done([{ ...machine, revokedAt: "2026-11-24" }]), false);
});

void test("the last step is the first result, offered once the way is clear", () => {
  // A Factory's first task is written on Home, right above the checklist.
  const prepared = { ...factoryOnly, ...ready };
  assert.equal(step(prepared, "value").action, undefined);
  assert.notEqual(
    step(prepared, "value").detail,
    step(factoryOnly, "value").detail,
  );
  assert.equal(setupSteps(prepared, "acme", true).complete, false);
  assert.equal(
    setupSteps({ ...prepared, finished: 1 }, "acme", true).complete,
    true,
  );
  // Finished work without an agreed specification is not what both parts
  // together are for.
  assert.equal(step({ ...empty, finished: 1 }, "value").done, false);
  assert.equal(step({ ...empty, finished: 1, built: 1 }, "value").done, true);
  assert.equal(step({ ...workOnly, reviewed: 1 }, "value").done, true);
  // The team does not hold the first result back.
  assert.deepEqual(step({ ...workOnly, workItems: 1 }, "value").action, {
    label: "Open proposals",
    href: "/acme/pay/proposals",
  });
});

void test("steps only administrators can take offer no action to others", () => {
  assert.equal(step(empty, "code", false).action, null);
  assert.equal(step(empty, "team", false).action, null);
  assert.deepEqual(step(empty, "machine", false).action, {
    label: "Connect",
    href: "/acme/factory/machines?add=1",
  });
  // Without an active project there is nowhere to write a proposal yet.
  assert.equal(step({ ...empty, project: null }, "proposal").action, null);
});

void test("inviting someone completes the team step before they join", () => {
  const team = step({ ...empty, invited: 2 }, "team");
  assert.equal(team.done, true);
  assert.equal(team.note, "2 invited, not joined yet");
  assert.equal(
    step({ ...empty, members: 3, invited: 1 }, "team").note,
    undefined,
  );
});
