import assert from "node:assert/strict";
import { test } from "node:test";
import {
  setupSteps,
  type SetupFacts,
} from "@lictory/platform/components/shell/home/setup";

const empty: SetupFacts = {
  project: { key: "PAY" },
  workItems: 0,
  codeConnections: [],
  runners: [],
  agents: [],
  channels: [],
  members: 1,
  invited: 0,
};

const done = (facts: SetupFacts, admin = true) =>
  Object.fromEntries(
    setupSteps(facts, "acme", admin).steps.map((s) => [s.id, s.done]),
  );

void test("a new organization has every step to do, in order", () => {
  const result = setupSteps(empty, "acme", true);
  assert.deepEqual(
    result.steps.map((s) => s.id),
    ["agent", "proposal", "team", "code", "channel"],
  );
  assert.equal(result.done, 0);
  assert.equal(result.complete, false);
});

void test("each step is done by the data it sets up", () => {
  assert.equal(
    done({ ...empty, codeConnections: [{ status: "active" }] }).code,
    true,
  );
  // A connection whose credentials stopped working is not set up.
  assert.equal(
    done({ ...empty, codeConnections: [{ status: "invalid" }] }).code,
    false,
  );
  assert.equal(
    done({ ...empty, agents: [{ archivedAt: "2026-11-24" }] }).agent,
    false,
  );
  assert.equal(done({ ...empty, agents: [{ archivedAt: null }] }).agent, true);
  // A direct conversation is not a channel.
  assert.equal(
    done({ ...empty, channels: [{ kind: "direct", archivedAt: null }] })
      .channel,
    false,
  );
  assert.equal(
    done({ ...empty, channels: [{ kind: "public", archivedAt: null }] })
      .channel,
    true,
  );
  assert.equal(done({ ...empty, members: 2 }).team, true);
  assert.equal(done({ ...empty, workItems: 1 }).proposal, true);
});

void test("the checklist completes without a runner: agents in Lictory need none", () => {
  const result = setupSteps(
    {
      codeConnections: [{ status: "active" }],
      runners: [],
      agents: [{ archivedAt: null }],
      channels: [{ kind: "private", archivedAt: null }],
      members: 4,
      invited: 0,
      project: { key: "PAY" },
      workItems: 3,
    },
    "acme",
    false,
  );
  assert.equal(result.complete, true);
  assert.equal(result.done, 5);
});

void test("steps only administrators can take offer no action to others", () => {
  const steps = setupSteps(empty, "acme", false).steps;
  const action = Object.fromEntries(steps.map((s) => [s.id, s.action]));
  assert.equal(action.code, null);
  assert.equal(action.team, null);
  assert.equal(action.agent?.href, "/acme/factory/agents?new=1");
  assert.equal(action.channel?.href, "/acme/channels");
  // Anyone may write a proposal in the project.
  assert.equal(action.proposal?.href, "/acme/pay/proposals");
  // Without an active project there is nowhere to write it yet.
  const none = setupSteps({ ...empty, project: null }, "acme", true).steps;
  assert.equal(none.find((s) => s.id === "proposal")!.action, null);
});

void test("inviting someone completes the team step before they join", () => {
  const result = setupSteps({ ...empty, invited: 2 }, "acme", true);
  const team = result.steps.find((s) => s.id === "team")!;
  assert.equal(team.done, true);
  assert.equal(team.note, "2 invited, not joined yet");
  const joined = setupSteps({ ...empty, members: 3, invited: 1 }, "acme", true);
  assert.equal(joined.steps.find((s) => s.id === "team")!.note, undefined);
});

void test("once code is connected, the code host step points to a runner", () => {
  const connected = { ...empty, codeConnections: [{ status: "active" }] };
  const code = (facts: SetupFacts) =>
    setupSteps(facts, "acme", true).steps.find((s) => s.id === "code")!;
  assert.equal(code(connected).note, "Add a runner so agents can change code");
  assert.equal(code(connected).action?.href, "/acme/factory/runners");
  // Lictory's own runner for hosted agents, one never connected, or a
  // revoked one is no machine.
  assert.equal(
    code({
      ...connected,
      runners: [
        { lastSeenAt: "2026-11-24T10:00:00Z", revokedAt: null, hosted: true },
        { lastSeenAt: null, revokedAt: null },
        {
          lastSeenAt: "2026-11-24T10:00:00Z",
          revokedAt: "2026-11-24T11:00:00Z",
        },
      ],
    }).note,
    "Add a runner so agents can change code",
  );
  const withRunner = code({
    ...connected,
    runners: [{ lastSeenAt: "2026-11-24T10:00:00Z", revokedAt: null }],
  });
  assert.equal(withRunner.note, undefined);
  assert.equal(withRunner.action, null);
});
