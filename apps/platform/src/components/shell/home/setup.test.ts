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
  taskStarted: false,
  modelConnected: false,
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
  modelConnected: true,
  agents: [{ archivedAt: null, kind: "runner" }],
};

const step = (facts: SetupFacts, id: string, admin = true) =>
  setupSteps(facts, "acme", admin).steps.find((s) => s.id === id)!;
const ids = (facts: SetupFacts) =>
  setupSteps(facts, "acme", true).steps.map((s) => s.id);

void test("the steps are those of the parts the organization uses", () => {
  assert.deepEqual(ids(factoryOnly), ["code", "model", "machine", "task"]);
  assert.deepEqual(ids(workOnly), ["proposal", "team", "value"]);
  assert.deepEqual(ids(empty), [
    "code",
    "model",
    "machine",
    "task",
    "proposal",
    "team",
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
  assert.equal(step({ ...empty, modelConnected: true }, "model").done, true);
  assert.equal(step({ ...empty, ...ready }, "task").done, false);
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
  const prepared = { ...factoryOnly, ...ready };
  assert.equal(step(factoryOnly, "task").action, undefined);
  assert.deepEqual(step(prepared, "task").action, {
    label: "New task",
    opens: "task",
  });
  assert.equal(
    step({ ...prepared, agents: [] }, "task").action?.label,
    "Add an agent",
  );
  assert.equal(
    setupSteps({ ...prepared, taskStarted: true }, "acme", true).complete,
    true,
  );
  assert.equal(step({ ...empty, built: 1 }, "value").done, true);
  assert.equal(step({ ...workOnly, reviewed: 1 }, "value").done, true);
  // The team does not hold the first result back.
  assert.deepEqual(step({ ...workOnly, workItems: 1 }, "value").action, {
    label: "Open proposals",
    href: "/acme/pay/proposals",
  });
});

void test("others do not see the steps only administrators can take", () => {
  const seen = (facts: SetupFacts) =>
    setupSteps(facts, "acme", false).steps.map((s) => s.id);
  assert.deepEqual(seen(empty), [
    "model",
    "machine",
    "task",
    "proposal",
    "value",
  ]);
  assert.match(step(empty, "task", false).detail ?? "", /administrator/);
  // Without an active project there is nowhere to write a proposal yet.
  assert.deepEqual(seen({ ...workOnly, project: null }), ["value"]);
  assert.equal(step({ ...empty, project: null }, "proposal").action, undefined);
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
