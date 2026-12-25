import assert from "node:assert/strict";
import { test } from "node:test";
import { assignment } from "@lictory/machine-protocol/protocol";
import { assigned } from "@lictory/machine/assigned";
import { harnessSetup } from "@lictory/machine/engine/harness";

const given = assignment.parse({
  attemptId: "att1",
  leaseToken: "lease",
  generation: 1,
  job: {
    id: "ses1",
    name: "PAY-1",
    title: "Round every line",
    prompt: "Round every line.",
    interactive: false,
    url: "https://lictory.example.test/s/ses1",
  },
  repository: {
    cloneUrl: "https://host.example.test/acme/pay.git",
    baseBranch: "main",
    branch: "lictory/pay-1",
    resumeRef: null,
    setupCommand: null,
  },
  profile: {
    harness: "claude",
    model: "claude-haiku-4-5",
    options: {},
    gateway: {
      baseUrl: "/api/machine/model/att1",
      key: "synthetic-gateway-key",
      wires: ["anthropic-messages"],
    },
    environment: {},
    runtimeMode: "full-access",
  },
  lictory: { mcpUrl: "/api/mcp", token: "synthetic-session-token" },
  inputCursor: 0,
  deadline: "2027-01-01T00:00:00.000Z",
  maxSeconds: 60,
});

void test("the agent gets Lictory's tools and its model at the address the machine knows", () => {
  const here = assigned(given, "http://10.0.0.5:3001/");
  const { settings, files } = harnessSetup(here.profile, here.environment);
  assert.partialDeepStrictEqual(settings, {
    mcpServers: {
      lictory: {
        transport: {
          type: "http",
          url: "http://10.0.0.5:3001/api/mcp",
          headers: [
            {
              name: "Authorization",
              value: "Bearer synthetic-session-token",
              sensitive: true,
            },
          ],
        },
      },
    },
  });
  assert.match(
    files.find((f) => f.path === ".claude/settings.json")!.text,
    /mcp__lictory/,
  );
  assert.equal(
    here.profile.gateway?.baseUrl,
    "http://10.0.0.5:3001/api/machine/model/att1",
  );
  // The token is known as a secret, and nowhere else in what the machine notes about the session.
  assert.deepEqual(here.environment.secrets, [
    {
      name: "LICTORY_SESSION_TOKEN",
      value: "synthetic-session-token",
      scope: "agent",
    },
  ]);
  assert.equal(here.lictory, null);
});
