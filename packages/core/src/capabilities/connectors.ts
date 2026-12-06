import { z } from "zod";
import {
  defineCapability,
  id,
  organizationId,
  webOnly,
  type AnyCapability,
} from "@lictory/core/capabilities/core";
import {
  createConnector,
  deleteConnector,
  listAgentConnectors,
  listConnectors,
  setAgentConnectors,
  setConnectorTool,
  testConnector,
  updateConnector,
} from "@lictory/core/connectors/connectors";

// Connectors (docs/internals/agents-at-work.md#connectors): remote MCP
// servers an organization connects once and gives to chosen agents that
// work in Lictory. Every operation stays with people in the browser
// (humanOnly `egress`): administrators connect systems and choose their
// tools, owners give them to their agents, and an agent never widens what
// it can reach. The token is write-only: no capability returns it.

const settingsWhere = "Organization settings → Connectors";
const agentWhere = "Factory → Agents → the agent → Connectors";
const egress = { reason: "egress" as const, where: settingsWhere };

const connectorId = id.describe("Connector id (see listConnectors).");
const auth = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({
    kind: z.literal("bearer"),
    secret: z.string().max(8192).optional(),
  }),
  z.object({
    kind: z.literal("header"),
    header: z.string().trim().min(1).max(64),
    secret: z.string().max(8192).optional(),
  }),
]);
const restrictions = {
  agentIds: z
    .array(id)
    .max(100)
    .nullable()
    .optional()
    .describe("Only these agents may be given it. Null: any agent."),
  projectIds: z
    .array(id)
    .max(50)
    .nullable()
    .optional()
    .describe(
      "Only agents whose scope lies inside these projects. Null: any project.",
    ),
};

const listConnectorsCapability = defineCapability({
  name: "listConnectors",
  title: "List connectors",
  description:
    "The organization's connectors: outside systems (remote MCP servers) its agents may be given, with their tools and which are enabled. Tokens are never returned; URLs only to administrators.",
  kind: "query",
  surfaces: webOnly,
  humanOnly: egress,
  input: z.object({ organizationId }),
  run: async (ctx, input) => ({
    connectors: await listConnectors(
      ctx.db,
      ctx.principal.userId,
      input.organizationId,
    ),
  }),
});

// After a connector is saved its tools are listed at once, so the
// administrator sees what they connected (or why it failed).
const createConnectorCapability = defineCapability({
  name: "createConnector",
  title: "Add connector",
  description:
    "Organization administrators: connect a remote MCP server (Streamable HTTP) with an optional token sent as a bearer token or a custom header, then list its tools. Every tool starts disabled.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: egress,
  external: true,
  input: z.object({
    organizationId,
    name: z.string().trim().min(1).max(60),
    url: z.string().trim().min(1).max(2048),
    auth,
    ...restrictions,
  }),
  async run(ctx, input) {
    const created = await createConnector(ctx.db, ctx.principal.userId, input);
    const tested = await testConnector(ctx.db, ctx.principal.userId, {
      organizationId: input.organizationId,
      connectorId: created.id,
    });
    ctx.effects.track("connector_created", {
      auth: input.auth.kind,
      ok: tested.result.ok,
    });
    return tested;
  },
});

const updateConnectorCapability = defineCapability({
  name: "updateConnector",
  title: "Change connector",
  description:
    "Organization administrators: rename a connector, change its URL or token, pause it, or limit it to agents or projects. Moving it to another server needs the token again.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: egress,
  input: z.object({
    organizationId,
    connectorId,
    name: z.string().trim().min(1).max(60).optional(),
    url: z.string().trim().min(1).max(2048).optional(),
    auth: auth.optional(),
    enabled: z.boolean().optional(),
    ...restrictions,
  }),
  run: async (ctx, input) => ({
    connector: await updateConnector(ctx.db, ctx.principal.userId, input),
  }),
});

const deleteConnectorCapability = defineCapability({
  name: "deleteConnector",
  title: "Remove connector",
  description:
    "Organization administrators: remove a connector. Its token and tools are forgotten and every agent loses it; its calls stay in the audit log.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: egress,
  destructive: true,
  input: z.object({ organizationId, connectorId }),
  run: (ctx, input) => deleteConnector(ctx.db, ctx.principal.userId, input),
});

const testConnectorCapability = defineCapability({
  name: "testConnector",
  title: "Test connector",
  description:
    "Organization administrators: connect to the server and refresh its tools. New tools start disabled; tools it no longer lists, or whose definition changed, are disabled.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: egress,
  external: true,
  input: z.object({ organizationId, connectorId }),
  run: (ctx, input) => testConnector(ctx.db, ctx.principal.userId, input),
});

const setConnectorToolCapability = defineCapability({
  name: "setConnectorTool",
  title: "Choose connector tool",
  description:
    "Organization administrators: enable or disable one of a connector's tools, or make it ask a person before each call.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: egress,
  idempotent: true,
  input: z.object({
    organizationId,
    connectorId,
    tool: z.string().min(1).max(128),
    enabled: z.boolean().optional(),
    asksFirst: z.boolean().optional(),
  }),
  run: async (ctx, input) => ({
    connector: await setConnectorTool(ctx.db, ctx.principal.userId, input),
  }),
});

const listAgentConnectorsCapability = defineCapability({
  name: "listAgentConnectors",
  title: "List agent connectors",
  description:
    "The connectors an agent has and, for its owner, the ones it could be given.",
  kind: "query",
  surfaces: webOnly,
  humanOnly: { reason: "egress", where: agentWhere },
  input: z.object({ organizationId, agentId: id }),
  run: (ctx, input) => listAgentConnectors(ctx.db, ctx.principal.userId, input),
});

const setAgentConnectorsCapability = defineCapability({
  name: "setAgentConnectors",
  title: "Give agent connectors",
  description:
    "The agent's owner: choose the connectors the agent may use. A connector reaches its system with the organization's credential, so giving it to an agent gives the agent that access.",
  kind: "command",
  surfaces: webOnly,
  humanOnly: { reason: "egress", where: agentWhere },
  idempotent: true,
  input: z.object({
    organizationId,
    agentId: id,
    connectorIds: z.array(connectorId).max(50),
  }),
  run: (ctx, input) => setAgentConnectors(ctx.db, ctx.principal.userId, input),
});

export const connectorCapabilities: AnyCapability[] = [
  listConnectorsCapability,
  createConnectorCapability,
  updateConnectorCapability,
  deleteConnectorCapability,
  testConnectorCapability,
  setConnectorToolCapability,
  listAgentConnectorsCapability,
  setAgentConnectorsCapability,
];
