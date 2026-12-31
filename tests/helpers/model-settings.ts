import type { CodingTool } from "@lictory/machine-protocol/profiles";
import type { PlanWindow } from "@lictory/machine-protocol/sign-ins";
import * as s from "@lictory/core/db/schema";
import { recordUsage } from "@lictory/core/gateway/usage";
import { withDb, type Seeded } from "./seed";

export function seedModels(
  { organizationId, owner }: Seeded,
  wire: "openai-responses" | "anthropic-messages" = "openai-responses",
) {
  return withDb(async (db) => {
    const id = crypto.randomUUID();
    await db.insert(s.modelConnection).values({
      id,
      organizationId,
      createdById: owner.id,
      name: "Studio",
      provider: "self-hosted",
      wires: [wire],
      baseUrl: "https://models.example.test/v1",
      checkedAt: new Date(),
      models: [
        {
          id: "studio-large",
          label: "Studio Large",
          price: { input: 3000000, output: 12000000 },
        },
        { id: "studio-fast", label: "Studio Fast" },
      ],
    });
    return id;
  });
}

// A plan that a machine is signed in to, with what its vendor said about its
// limits. Without `personal` it is the organization's, which only a ChatGPT
// plan can be.
export function seedPlan(
  { organizationId, owner }: Seeded,
  runnerId: string,
  plan: {
    name: string;
    tool: CodingTool;
    personal?: boolean;
    account: string;
    // Null: the tool has not said.
    windows: PlanWindow[] | null;
  },
) {
  return withDb(async (db) => {
    const id = crypto.randomUUID();
    await db.insert(s.modelConnection).values({
      id,
      organizationId,
      createdById: owner.id,
      ownerId: plan.personal ? owner.id : null,
      name: plan.name,
      provider: "plan",
      codingTool: plan.tool,
      wires: [],
      models: [],
    });
    await db.insert(s.machineSignIn).values({
      organizationId,
      connectionId: id,
      runnerId,
      serial: crypto.randomUUID(),
      state: "signed_in",
      account: plan.account,
      limits: plan.windows && {
        checkedAt: new Date().toISOString(),
        windows: plan.windows,
      },
    });
  });
}

// A quarter of use: every agent once a day, what Lictory asks models itself,
// and one call whose price nobody knows.
export function seedUsage(
  { organizationId, projectId, owner }: Seeded,
  agents: readonly { id: string; model: string; plan?: boolean }[],
) {
  return withDb((db) =>
    db.transaction(async (tx) => {
      const base = {
        organizationId,
        projectId: null,
        agentId: null,
        sessionId: null,
        attemptId: null,
        connectionId: null,
        requestedById: owner.id,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        estimated: false,
      };
      for (const purpose of [
        "litto",
        "hosted",
        "analysis",
        "summary",
        "legacy",
      ] as const)
        await recordUsage(tx, {
          ...base,
          projectId: purpose === "analysis" ? projectId : null,
          agentId: purpose === "hosted" ? agents[0]!.id : null,
          model: "studio-large",
          requestedById: purpose === "legacy" ? null : owner.id,
          purpose,
          id: crypto.randomUUID(),
          source: purpose === "legacy" ? "harness" : "lictory",
          inputTokens: 1500,
          outputTokens: 320,
          cost: purpose === "legacy" ? null : { costMicroUsd: 54000 },
        });
      const now = Date.now();
      for (const [a, { id, model, plan }] of agents.entries()) {
        for (let day = 0; day < 90; day++) {
          const createdAt = new Date(now - day * 86_400_000);
          // Little on weekends, and never the same two days in a row.
          const quiet = [0, 6].includes(createdAt.getUTCDay()) ? 8 : 1;
          const size = Math.ceil(
            ((((day + 3) * (a + 7) * 31) % 47) + 12) / quiet / (a + 1),
          );
          await recordUsage(tx, {
            ...base,
            projectId,
            agentId: id,
            sessionId: crypto.randomUUID(),
            id: crypto.randomUUID(),
            model,
            source: plan ? "harness" : "gateway",
            inputTokens: size * 60_000,
            cachedInputTokens: size * 48_000,
            cacheWriteTokens: size * 6_000,
            outputTokens: size * 2_100,
            cost: {
              costMicroUsd: size * 97_500,
              cacheReadMicroUsd: size * 14_400,
              cacheWriteMicroUsd: size * 22_500,
              outputMicroUsd: size * 42_600,
              cacheSavedMicroUsd: size * 129_600,
            },
            createdAt,
          });
        }
      }
      await recordUsage(tx, {
        ...base,
        projectId,
        agentId: agents[0]!.id,
        sessionId: crypto.randomUUID(),
        id: crypto.randomUUID(),
        model: "studio-fast",
        source: "gateway",
        inputTokens: 90_000,
        outputTokens: 4_000,
        cost: null,
      });
    }),
  );
}
