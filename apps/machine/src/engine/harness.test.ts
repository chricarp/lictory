import type { Assignment } from "@lictory/machine-protocol/protocol";
import {
  codingTools as harnesses,
  type CodingTool as Harness,
} from "@lictory/machine-protocol/profiles";
import { assignedEnvironment } from "@lictory/machine-protocol/environment";
import assert from "node:assert/strict";
import { test } from "node:test";
import { leadBriefing } from "@lictory/machine/engine/upstream";
import { contains } from "@lictory/machine/test/check.test-helper";
import { agentSetup, harnessSetup } from "@lictory/machine/engine/harness";

const KEY = "gateway-key-0123456789";
const profile = (
  over: Partial<Assignment["profile"]>,
): Assignment["profile"] => ({
  harness: "claude",
  model: "some-model",
  options: {},
  runtimeMode: "auto-accept-edits",
  gateway: null,
  environment: {},
  helpers: [],
  ...over,
});
const nothing = assignedEnvironment.parse({});
const gateway = (
  ...wires: NonNullable<Assignment["profile"]["gateway"]>["wires"]
) => ({
  baseUrl: "https://lictory.example.test/gateway",
  key: KEY,
  wires,
});

void test("only the profile's harness is on, with the profile's permissions", () => {
  for (const harness of Object.keys(harnesses) as Harness[]) {
    const { settings, selection } = harnessSetup(profile({ harness }), nothing);
    const instances = settings.providerInstances as Record<
      string,
      { enabled: boolean }
    >;
    assert.deepEqual(
      Object.keys(instances).filter((id) => instances[id]!.enabled),
      [selection.instanceId],
    );
    assert.equal(settings.defaultRuntimeMode, "auto-accept-edits");
  }
});

void test("each helper is an instance of its own, with its own key and nobody else's", () => {
  const helper = (id: string, harness: Harness, key: string) => ({
    ...profile({ harness }),
    id,
    name: `Helper ${id}`,
    gateway: {
      ...gateway("openai-chat", "openai-responses", "anthropic-messages"),
      key,
    },
  });
  const { settings, helpers, files } = harnessSetup(
    profile({
      gateway: gateway("anthropic-messages"),
      helpers: [
        helper("a", "claude", "key-of-a"),
        helper("b", "pi", "key-of-b"),
        helper("c", "pi", "key-of-c"),
      ],
    }),
    nothing,
  );
  const instances = settings.providerInstances as Record<
    string,
    { enabled: boolean }
  >;
  const holding = (key: string) =>
    Object.keys(instances).filter((id) =>
      JSON.stringify(instances[id]).includes(key),
    );
  assert.deepEqual(holding(KEY), ["claudeAgent"]);
  assert.equal(holding("key-of-a").length, 1);
  assert.equal(helpers.get(holding("key-of-a")[0]!)!.name, "Helper a");
  // Pi reads one file for both.
  const { providers } = JSON.parse(
    files.find((f) => f.path.endsWith("models.json"))!.text,
  ) as { providers: Record<string, { apiKey: string }> };
  assert.partialDeepStrictEqual(Object.values(providers), [
    { apiKey: "key-of-b" },
    { apiKey: "key-of-c" },
  ]);
});

void test("the project's tools get the secrets they name, and only those the agent may read", () => {
  const environment = (scope: string) =>
    assignedEnvironment.parse({
      mcpServers: {
        tickets: {
          url: "https://mcp.example.test",
          headers: { "x-key": "k ${TOKEN}" },
        },
      },
      secrets: [{ name: "TOKEN", value: "s3cret", scope }],
      skills: [{ name: "release", text: "# How we release\nTag it." }],
    });
  const { settings, files } = harnessSetup(profile({}), environment("agent"));
  assert.partialDeepStrictEqual(settings.mcpServers, {
    tickets: {
      transport: {
        type: "http",
        headers: [{ name: "x-key", value: "k s3cret" }],
      },
    },
  });
  contains(
    files.map((f) => f.path),
    ".claude/skills/release/SKILL.md",
  );
  assert.throws(() => harnessSetup(profile({}), environment("setup")), /TOKEN/);
});

void test("only a trusted server's tools run without asking a person", () => {
  const settings = (trusted: string[]) =>
    harnessSetup(
      profile({}),
      assignedEnvironment.parse({ trusted }),
    ).files.find((f) => f.path === ".claude/settings.json")?.text;
  assert.deepEqual(JSON.parse(settings(["tracker"])!), {
    permissions: { allow: ["mcp__tracker"] },
  });
  assert.equal(settings([]), undefined);
});

void test("a profile that cannot work is refused before anything starts", () => {
  assert.throws(() =>
    agentSetup(profile({ gateway: gateway("openai-chat") }), "x"),
  );
  assert.throws(() =>
    agentSetup(
      profile({ gateway: gateway("anthropic-messages"), model: null }),
      "x",
    ),
  );
});

void test("the lead names each hand-off, preserves isolation and checks the merged result", () => {
  const helper = (id: string) => ({
    ...profile({ harness: "claude" }),
    name: id,
    id,
    instructions: "Verify " + id,
  });
  const first = harnessSetup(
    profile({
      name: "Ada",
      way: "compare",
      helpers: [helper("one"), helper("two")],
    }),
    nothing,
  );
  const second = harnessSetup(
    profile({
      helpers: [helper("two")],
      disabled: [{ id: "one", harness: "claude" }],
    }),
    nothing,
  );
  const [one, two] = first.helpers.keys();
  assert.equal(second.helpers.get(two!)?.id, "two");
  assert.equal(
    (second.settings.providerInstances as Record<string, { enabled: boolean }>)[
      one!
    ]!.enabled,
    false,
  );
  assert.ok(
    first.files.some(
      (f) => f.path.includes(one!) && f.text.includes("Verify one"),
    ),
  );
  for (const word of [
    "Ada",
    "one",
    "two",
    "$HOME/",
    'isolation:"worktree"',
    "Commit before",
    "Merge the commits",
    "save each candidate",
    "after merging",
    "each result",
    "Never silently",
    "at least two",
  ])
    assert.ok(first.briefing!.includes(word), word);
  assert.match(leadBriefing("review", "Ada", []), /at most three rounds/);
  assert.match(leadBriefing("crew", "Ada", []), /No crew member/);
  assert.match(leadBriefing("solo", "Ada", []), /Do not delegate/);
});
