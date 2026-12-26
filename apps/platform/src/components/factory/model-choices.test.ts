import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentEntity, RunnerEntity } from "@lictory/core/factory/entities";
import type { ModelConnectionView } from "@lictory/core/gateway/connections";
import {
  modelOffers,
  offerOf,
  ownModel,
} from "@lictory/platform/components/factory/model-choices";

const agent: AgentEntity = {
  type: "agent",
  id: "forge",
  handle: "forge",
  name: "Forge",
  description: "",
  role: "",
  homeProjectId: null,
  homeTeamId: null,
  avatar: null,
  ownerId: "ada",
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
  createdAt: "2026-01-05T09:00:00.000Z",
  updatedAt: "2026-01-05T09:00:00.000Z",
  archivedAt: null,
};
const connection = (
  id: string,
  over: Partial<ModelConnectionView>,
): ModelConnectionView => ({
  id,
  name: id,
  owner: null,
  installation: false,
  workModel: null,
  canServeWork: false,
  enabled: true,
  problem: null,
  checkedAt: null,
  agents: [],
  steps: [],
  provider: "anthropic",
  providerLabel: "Anthropic",
  codingTool: null,
  compatibleTools: ["claude"],
  models: [{ id: "sonnet", label: "Sonnet", ownPrice: false, price: null }],
  settings: null,
  signedIn: false,
  signIns: null,
  ...over,
});
const machine = (harnesses: RunnerEntity["harnesses"][number]["id"][]) => {
  const runner: Pick<
    RunnerEntity,
    "revokedAt" | "hosted" | "ownerId" | "harnesses"
  > = {
    revokedAt: null,
    hosted: false,
    ownerId: null,
    harnesses: harnesses.map((id) => ({ id, version: "1" })),
  };
  return runner;
};
const names = (
  connections: ModelConnectionView[],
  runners = [machine(["claude-code", "codex"])],
) =>
  modelOffers(agent, connections, runners, "ada").map(
    (o) => `${o.connection.id}/${o.choice.model}/${o.choice.codingTool}`,
  );

void test("only models this person can use now are offered", () => {
  const plan = { provider: "plan", codingTool: "claude", models: [] } as const;
  assert.deepEqual(
    names([
      connection("shared", {}),
      connection("mine", { owner: { id: "ada", name: "Ada" } }),
      connection("theirs", { owner: { id: "bob", name: "Bob" } }),
      connection("off", { enabled: false }),
      connection("broken", { problem: "The key was refused." }),
      connection("signed-out", { ...plan, models: [] }),
      connection("plan", { ...plan, models: [], signedIn: true }),
    ]),
    ["shared/sonnet/claude", "mine/sonnet/claude", "plan//claude"],
  );
});

void test("another coding tool does the work only where a machine has it", () => {
  const gpt = connection("gpt", {
    compatibleTools: ["codex", "opencode"],
    models: [{ id: "gpt", label: null, ownPrice: false, price: null }],
  });
  assert.deepEqual(names([gpt]), ["gpt/gpt/codex"]);
  assert.deepEqual(names([gpt], [machine(["claude-code"])]), []);
  assert.deepEqual(
    names([gpt], [{ ...machine(["codex"]), ownerId: "bob" }]),
    [],
  );
});

void test("a choice that is no longer listed is not offered, a plan takes any name", () => {
  const offers = modelOffers(
    agent,
    [
      connection("shared", {}),
      connection("plan", {
        provider: "plan",
        codingTool: "claude",
        models: [],
        signedIn: true,
      }),
    ],
    [machine(["claude-code"])],
    "ada",
  );
  const choice = { codingTool: "claude", model: "opus" } as const;
  assert.equal(
    offerOf(offers, { ...choice, connectionId: "shared" }),
    undefined,
  );
  assert.ok(offerOf(offers, { ...choice, connectionId: "plan" }));
});

void test("the agent's own model says why it would wait", () => {
  const set = { ...agent, model: "opus", modelConnectionId: "shared" };
  assert.deepEqual(ownModel(agent, [connection("shared", {})], "ada"), {
    label: "Sonnet",
  });
  assert.match(
    ownModel(set, [connection("shared", {})], "ada").problem!,
    /no longer has opus/,
  );
  assert.match(ownModel(set, [], "ada").problem!, /was removed/);
});
