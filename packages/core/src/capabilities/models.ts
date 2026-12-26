import { z } from "zod";
import {
  defineCapability,
  everywhere,
  id,
  organizationId,
  webOnly,
  type AnyCapability,
} from "@lictory/core/capabilities/core";
import {
  listBudgets,
  removeBudget,
  setBudget,
} from "@lictory/core/gateway/budgets";
import {
  chooseWorkModel,
  checkModelConnection,
  connectModel,
  listModelConnections,
  removeModelConnection,
  setAgentModel,
  signOutModelConnection,
  updateModelConnection,
} from "@lictory/core/gateway/connections";
import { getSpend, spendGroups } from "@lictory/core/gateway/usage";
import {
  codingTool,
  modelProviders,
  modelWires,
} from "@lictory/machine-protocol/profiles";

// Whose models agents use and what they may cost
// (docs/internals/models-and-money.md). Keys and the choice of whose
// models work is done with stay with people (humanOnly `credentials`), and so
// do limits (`autonomy`): an agent never raises its own. What is connected and
// what was spent every surface may read. A key is write-only.

const settingsWhere = "Organization settings → Models";
const credentials = { reason: "credentials" as const, where: settingsWhere };
const autonomy = {
  reason: "autonomy" as const,
  where: "Organization settings → Spend and budgets",
};

const connectionId = id.describe(
  "Model connection id (see listModelConnections).",
);
const dollars = z.number().nonnegative().max(10_000);
const settings = {
  baseUrl: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .describe("The server's address, where the provider has none of its own."),
  wires: z
    .array(z.enum(modelWires))
    .max(3)
    .optional()
    .describe("Protocols the server speaks. Left out: Lictory finds out."),
  models: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(200),
        label: z.string().trim().min(1).max(120).optional(),
        price: z
          .object({
            input: dollars,
            cachedInput: dollars.optional(),
            output: dollars,
          })
          .optional()
          .describe(
            "Dollars per million tokens. Left out: the vendor's list price, if there is one.",
          ),
      }),
    )
    .max(200)
    .optional()
    .describe(
      "The first is what an agent without a model gets. Empty: the best the provider lists.",
    ),
};
type ModelsInput = z.output<z.ZodObject<typeof settings>>["models"];
const micro = (value: number) => Math.round(value * 1e6);
const entries = (models: ModelsInput) =>
  models?.map(({ id, label, price }) => ({
    id,
    ...(label !== undefined && { label }),
    ...(price && {
      price: {
        input: micro(price.input),
        output: micro(price.output),
        ...(price.cachedInput !== undefined && {
          cachedInput: micro(price.cachedInput),
        }),
      },
    }),
  }));

const listModelConnectionsCapability = defineCapability({
  name: "listModelConnections",
  title: "List model connections",
  description:
    "Models for Litto, Work & Spaces and agents. Includes the installation model when provided, provider keys, model servers and signed-in plans, with their models, prices (dollars per million tokens) and what is wrong with each. Includes the caller's own connections; keys are never returned.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({ organizationId }),
  run: async (ctx, input) => ({
    connections: await listModelConnections(
      ctx.db,
      ctx.principal.userId,
      input.organizationId,
    ),
  }),
});

const connectModelCapability = defineCapability({
  name: "connectModel",
  title: "Connect models",
  description:
    "Connect a model provider with a key, a model server of one's own, or a plan that is signed in on each machine. The provider is asked first; what it refuses is not stored. Administrators connect for the organization, anyone their own.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: credentials,
  external: true,
  input: z.object({
    organizationId,
    name: z.string().trim().min(1).max(80),
    personal: z.boolean(),
    provider: z.enum(modelProviders).exclude(["tool-token"]),
    codingTool: codingTool.nullable().optional(),
    key: z.string().max(8192).optional(),
    ...settings,
  }),
  async run(ctx, input) {
    const connection = await connectModel(ctx.db, ctx.principal.userId, {
      ...input,
      models: entries(input.models),
    });
    ctx.effects.track("model_connected", {
      provider: input.provider,
      personal: input.personal,
    });
    return { connection };
  },
});

const updateModelConnectionCapability = defineCapability({
  name: "updateModelConnection",
  title: "Change model connection",
  description:
    "Rename a model connection, replace its key, change its address, models or prices, or turn it off. The provider is asked before a new key or address replaces the old one; a new address needs the key again.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: credentials,
  external: true,
  input: z.object({
    organizationId,
    connectionId,
    name: z.string().trim().min(1).max(80).optional(),
    key: z.string().max(8192).optional(),
    enabled: z.boolean().optional(),
    ...settings,
  }),
  run: async (ctx, input) => ({
    connection: await updateModelConnection(ctx.db, ctx.principal.userId, {
      ...input,
      models: entries(input.models),
    }),
  }),
});

const checkModelConnectionCapability = defineCapability({
  name: "checkModelConnection",
  title: "Check model connection",
  description:
    "Ask the provider now whether a model connection works. It answers one word, which it may bill.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: credentials,
  external: true,
  input: z.object({ organizationId, connectionId }),
  run: async (ctx, input) => ({
    connection: await checkModelConnection(ctx.db, ctx.principal.userId, input),
  }),
});

const removeModelConnectionCapability = defineCapability({
  name: "removeModelConnection",
  title: "Remove model connection",
  description:
    "Forget a model connection and its key, and sign its plan out everywhere. Work that uses it stops. What it spent stays in the reports.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: credentials,
  destructive: true,
  input: z.object({ organizationId, connectionId }),
  run: (ctx, input) =>
    removeModelConnection(ctx.db, ctx.principal.userId, input),
});

const signOutModelConnectionCapability = defineCapability({
  name: "signOutModelConnection",
  title: "Sign out of plan",
  description:
    "End a plan's sign-in on one machine, or on all of them. The machine forgets the login as soon as it hears of it.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: credentials,
  destructive: true,
  idempotent: true,
  input: z.object({ organizationId, connectionId, runnerId: id.optional() }),
  run: async (ctx, input) => ({
    connection: await signOutModelConnection(
      ctx.db,
      ctx.principal.userId,
      input,
    ),
  }),
});

const setAgentModelCapability = defineCapability({
  name: "setAgentModel",
  title: "Choose agent's model",
  description:
    "The agent's owner: choose the model connection and model the agent uses on machines. No connection: the only one that fits. No model: the first of its connection.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: {
    reason: "credentials",
    where: "Agents → the agent → Edit → Model",
  },
  idempotent: true,
  input: z.object({
    organizationId,
    agentId: id,
    connectionId: connectionId.nullable(),
    model: z.string().trim().min(1).max(200).nullable(),
  }),
  run: (ctx, input) => setAgentModel(ctx.db, ctx.principal.userId, input),
});

const listBudgetsCapability = defineCapability({
  name: "listBudgets",
  title: "List budgets",
  description:
    "Daily or monthly model budgets across Lictory and machines, how much is spent, and which agents wait because their price is unknown. Administrators see every budget, others those of their own agents.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({ organizationId }),
  run: async (ctx, input) => ({
    budgets: await listBudgets(
      ctx.db,
      ctx.principal.userId,
      input.organizationId,
    ),
  }),
});

const setBudgetCapability = defineCapability({
  name: "setBudget",
  title: "Set budget",
  description:
    "Organization administrators: limit what agents may spend per UTC day or month, for the organization, one project or one agent, in dollars, tokens or both. Setting it again changes it. Agents wait when it is reached.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: autonomy,
  idempotent: true,
  input: z.object({
    organizationId,
    projectId: id.nullable().optional(),
    agentId: id.nullable().optional(),
    period: z.enum(["day", "month"]),
    limitUsd: z.number().positive().max(1e9).nullable().optional(),
    limitTokens: z.number().int().positive().max(1e15).nullable().optional(),
  }),
  run: async (ctx, input) => ({
    budget: await setBudget(ctx.db, ctx.principal.userId, input),
  }),
});

const removeBudgetCapability = defineCapability({
  name: "removeBudget",
  title: "Remove budget",
  description:
    "Organization administrators: remove a budget. Work it held back goes on.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: autonomy,
  destructive: true,
  input: z.object({ organizationId, budgetId: id }),
  run: (ctx, input) => removeBudget(ctx.db, ctx.principal.userId, input),
});

const day = z.iso.date().describe("UTC day, YYYY-MM-DD.");
const getSpendCapability = defineCapability({
  name: "getSpend",
  title: "Get spend",
  description:
    "Model usage in Lictory and on machines. Tokens, dollars and calls by purpose, day, project, agent, person, model, session or task, the last 30 days unless a range is given. Calls of unknown price are counted in `unpriced`, never as free. Administrators see everyone's, others what they started and what their own agents used.",
  kind: "query",
  surfaces: everywhere,
  input: z.object({
    organizationId,
    group: z
      .enum(spendGroups)
      .default("day")
      .describe("`session` and `task`: the 200 that cost most."),
    from: day.optional(),
    to: day.optional(),
    projectId: id.optional(),
    agentId: id.optional().describe("Limit spend to this agent."),
    sessionId: id.optional().describe("Limit spend to this session."),
    tasks: z
      .boolean()
      .optional()
      .describe(
        "With `sessionId`: also the sessions that continue it and every task they started.",
      ),
  }),
  run: (ctx, input) => getSpend(ctx.db, ctx.principal.userId, input),
});

const chooseWorkModelCapability = defineCapability({
  name: "chooseWorkModel",
  title: "Choose the model for Litto and Work & Spaces",
  description:
    "Organization administrators choose the installation model or a shared API key and model for Litto, reviews, summaries and agents running in Lictory.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: credentials,
  input: z.object({
    organizationId,
    connectionId,
    model: z.string().min(1).max(200),
  }),
  run: (ctx, input) => chooseWorkModel(ctx.db, ctx.principal.userId, input),
});

export const modelCapabilities: AnyCapability[] = [
  chooseWorkModelCapability,
  listModelConnectionsCapability,
  connectModelCapability,
  updateModelConnectionCapability,
  checkModelConnectionCapability,
  removeModelConnectionCapability,
  { ...signOutModelConnectionCapability, part: "factory" },
  { ...setAgentModelCapability, part: "factory" },
  listBudgetsCapability,
  setBudgetCapability,
  removeBudgetCapability,
  getSpendCapability,
];
