import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@lictory/core/capabilities/core";
import { getCapability } from "@lictory/core/capabilities/registry";
import {
  ASK_PERSON,
  FINISH,
  LOAD_TOOLS,
} from "@lictory/core/factory/hosted/conversation";
import {
  hostedCapabilities,
  hostedTools,
  loadedFamilies,
  loadToolsResult,
  notLoaded,
  toolFamilies,
  type ToolFamily,
} from "@lictory/core/factory/hosted/tools";

const agent = (access: "read" | "write"): Principal => ({
  userId: "owner",
  surface: "mcp",
  tokenId: "token",
  access,
  agent: {
    id: "agent",
    organizationId: "org",
    name: "Scribe",
    handle: "scribe",
    access,
    projectIds: null,
    sessionId: "session",
  },
});
const families = Object.keys(toolFamilies) as ToolFamily[];
const sessionTools = [ASK_PERSON, FINISH, LOAD_TOOLS];
const capabilityNames = (tools: object) =>
  Object.keys(tools).filter((name) => !sessionTools.includes(name));

void test("every tool of a family is a capability agents may call, in one family", () => {
  const all = families.flatMap((family) => toolFamilies[family].tools);
  assert.deepEqual(
    all.filter((name) => !getCapability(name, "mcp")),
    [],
    "Rename or remove these in toolFamilies.",
  );
  assert.equal(new Set(all).size, all.length);
});

void test("a step carries the tools an agent commonly uses and loads the rest by family", () => {
  const capabilities = hostedCapabilities(agent("write"));
  const first = hostedTools(capabilities, "org");
  const everything = hostedTools(capabilities, "org", new Set(families));
  // Every capability once every family is loaded, and then nothing to load.
  assert.equal(capabilityNames(everything).length, capabilities.size);
  assert.ok(!(LOAD_TOOLS in everything));
  // Without loading, well under two thirds of them, the common ones kept.
  assert.ok(capabilityNames(first).length < capabilities.size * 0.65);
  for (const name of [
    "getWorkItem",
    "createWorkItem",
    "postChannelMessage",
    "searchProductKnowledge",
    "claimItem",
    "proposePageChange",
  ])
    assert.ok(name in first, name);
  assert.ok(!("createIteration" in first));
  assert.ok(LOAD_TOOLS in first && ASK_PERSON in first && FINISH in first);

  const planning = hostedTools(
    capabilities,
    "org",
    new Set(["planning"] as const),
  );
  assert.ok("createIteration" in planning);
  assert.equal(
    capabilityNames(planning).length,
    capabilityNames(first).length +
      toolFamilies.planning.tools.filter((name) => capabilities.has(name))
        .length,
  );
});

void test("a read-only agent is offered queries only, loaded or not", () => {
  const capabilities = hostedCapabilities(agent("read"));
  const tools = hostedTools(capabilities, "org", new Set(families));
  const commands = capabilityNames(tools).filter(
    (name) => capabilities.get(name)!.kind !== "query",
  );
  assert.deepEqual(commands, []);
  assert.ok(!("createWorkItem" in tools) && "getWorkItem" in tools);
  assert.ok(
    capabilityNames(hostedTools(capabilities, "org")).length <
      capabilities.size * 0.75,
  );
  // Loading a family adds only what it may call.
  const result = loadToolsResult(capabilities, { families: ["planning"] });
  assert.equal(result.isError, false);
  assert.match(result.output, /getIterationReport/);
  assert.doesNotMatch(result.output, /createIteration/);
});

void test("loaded families come from the current run's load_tools calls", () => {
  const call = (sequence: number, input: unknown) => ({
    sequence,
    type: "tool_call",
    data: { callId: `c${sequence}`, name: LOAD_TOOLS, input },
  });
  const queued = (sequence: number) => ({
    sequence,
    type: "status",
    data: { phase: "queued" },
  });
  // A retry starts a new run, whose conversation never loaded pages.
  const events = [
    queued(1),
    call(2, { families: ["pages"] }),
    queued(3),
    call(4, { families: ["planning", "agents"] }),
    call(5, { families: ["nonsense"] }),
    // The model was told this one failed: it loaded nothing.
    call(6, { families: ["attachments"] }),
    {
      sequence: 7,
      type: "tool_result",
      data: { callId: "c6", output: "not valid", isError: true },
    },
  ];
  assert.deepEqual([...loadedFamilies(events)].sort(), ["agents", "planning"]);
  assert.equal(
    loadToolsResult(new Map(), { families: ["nonsense"] }).isError,
    true,
  );
  assert.match(
    notLoaded("createIteration") ?? "",
    /planning tools: call load_tools/,
  );
  assert.equal(notLoaded("getWorkItem"), null);
});
