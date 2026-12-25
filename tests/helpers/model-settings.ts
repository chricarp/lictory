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

export function seedSpend(
  { organizationId, projectId, owner }: Seeded,
  agentId: string,
) {
  return withDb((db) =>
    db.transaction(async (tx) => {
      const today = new Date();
      for (const purpose of [
        "litto",
        "hosted",
        "analysis",
        "summary",
        "legacy",
      ] as const) {
        await recordUsage(tx, {
          organizationId,
          projectId: purpose === "analysis" ? projectId : null,
          agentId: purpose === "hosted" ? agentId : null,
          sessionId: null,
          attemptId: null,
          connectionId: null,
          model: "studio-large",
          requestedById: purpose === "legacy" ? null : owner.id,
          purpose,
          id: crypto.randomUUID(),
          source: purpose === "legacy" ? "harness" : "lictory",
          inputTokens: 1500,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 320,
          costMicroUsd: purpose === "legacy" ? null : 54000,
          atMostMicroUsd: 0,
          estimated: false,
        });
      }
      for (let i = 1; i <= today.getUTCDate(); i++) {
        const date = new Date(today);
        date.setUTCDate(i);
        for (const model of i === today.getUTCDate()
          ? ["studio-large", "studio-fast"]
          : ["studio-large"]) {
          await recordUsage(tx, {
            organizationId,
            projectId,
            agentId,
            sessionId: crypto.randomUUID(),
            id: crypto.randomUUID(),
            requestedById: owner.id,
            connectionId: null,
            attemptId: null,
            model,
            inputTokens: i * 1500,
            cachedInputTokens: 0,
            cacheWriteTokens: 0,
            outputTokens: i * 60,
            source: "gateway",
            costMicroUsd:
              model === "studio-fast" ? null : (((i * 91) % 23) + 1) * 137000,
            atMostMicroUsd: 0,
            estimated: false,
            createdAt: date,
          });
        }
      }
    }),
  );
}
