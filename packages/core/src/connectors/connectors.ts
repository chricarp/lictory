import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { partOn } from "@lictory/core/domain/part-filter";
import { DomainError, partOffError } from "@lictory/core/domain/errors";
import {
  agentReadable,
  connectorReadable,
  readableProjectIds,
} from "@lictory/core/domain/project-access";
import {
  authorize,
  isAdmin,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  decryptCredential,
  derivedCredentialsKeyInProduction,
  encryptCredential,
} from "@lictory/core/lib/credentials";
import { envBoolean, type Environment } from "@lictory/core/lib/env";
import {
  checkDestinationUrl,
  EgressError,
  type EgressPolicy,
  type EgressPurpose,
  type Resolver,
} from "@lictory/core/lib/egress";
import { serverVersion } from "@lictory/core/lib/app-version";
import {
  ConnectorError,
  McpConnection,
  type McpEndpoint,
  type McpTool,
} from "@lictory/core/connectors/mcp-client";
import {
  agentUsesConnectors,
  connectorAdmits,
} from "@lictory/core/connectors/rules";
import { tr } from "@lictory/core/i18n/text";

// Connectors (docs/internals/agents-at-work.md#connectors): remote MCP
// servers an organization's administrators connect once, whose tools they
// enable one by one, and which agents' owners give to their agents that
// work in Lictory. A connector call is made by Lictory's server with the
// organization's credential, so giving an agent a connector gives it that
// system's access (as far as the enabled tools reach).
//
// Configuration is a person's (humanOnly `egress`): administrators add,
// change and remove connectors and choose tools; owners assign. The secret
// is encrypted at rest, never returned, never sent to browsers or runners
// and never projected. Calls are made by tools.ts.

type ConnectorRow = typeof s.connector.$inferSelect;
type ToolRow = typeof s.connectorTool.$inferSelect;
export type AuthKind = "none" | "bearer" | "header";

const MAX_CONNECTORS = 50;
// A listing waits this long and reads at most this much.
const LIST_TIMEOUT_MS = 15_000;
const LIST_MAX_BYTES = 2 * 1024 * 1024;
// Tool lists are refreshed this often by the worker.
export const REFRESH_EVERY_MS = 6 * 60 * 60_000;
const REFRESH_LEASE_MS = 2 * 60_000;

// ---------------------------------------------------------------- egress

export const connectorPurpose: EgressPurpose = {
  singular: "connector",
  setting: "CONNECTORS_ALLOW_PRIVATE_NETWORKS",
  userAgent: "Lictory-Connectors/1",
};

export function connectorEgressPolicy(
  environment: Environment = process.env,
): EgressPolicy {
  return {
    allowPrivateNetworks:
      envBoolean("CONNECTORS_ALLOW_PRIVATE_NETWORKS", environment) ?? false,
    purpose: connectorPurpose,
  };
}

// Tests substitute a resolver; production resolves with the system's.
export type ConnectorNetwork = { resolve?: Resolver };

function destination(url: string) {
  try {
    return checkDestinationUrl(url, connectorEgressPolicy());
  } catch (error) {
    if (error instanceof EgressError)
      throw new DomainError(
        "validation",
        error.message,
        undefined,
        error.reason,
      );
    throw error;
  }
}

// ---------------------------------------------------------------- secrets

const aad = (row: Pick<ConnectorRow, "id" | "organizationId">) =>
  `connector:${row.organizationId}:${row.id}`;

export function authOf(
  row: Pick<
    ConnectorRow,
    "id" | "organizationId" | "authKind" | "authHeader" | "secret"
  >,
): McpEndpoint["auth"] {
  if (row.authKind === "none" || !row.secret) return null;
  const secret = decryptCredential<string>(aad(row), row.secret);
  return row.authKind === "bearer"
    ? { header: "authorization", value: `Bearer ${secret}` }
    : { header: row.authHeader!, value: secret };
}

async function assertCanStoreSecrets(tx: Tx) {
  if (!derivedCredentialsKeyInProduction(process.env)) return;
  const [stored] = await tx
    .select({ id: s.connector.id })
    .from(s.connector)
    .where(sql`${s.connector.secret} is not null`)
    .limit(1);
  if (!stored)
    throw new DomainError(
      "unavailable",
      tr(
        "Connector tokens cannot be stored: DELIVERY_CREDENTIALS_KEY is not set. An operator must set it and restart Lictory (see docs/operations/configuration.md).",
      ),
    );
}

// ---------------------------------------------------------------- views

export type ConnectorToolView = {
  name: string;
  title: string | null;
  description: string;
  enabled: boolean;
  asksFirst: boolean;
  // What the server claims about the tool; not a guarantee.
  readOnlyHint: boolean | null;
  destructiveHint: boolean | null;
  removed: boolean;
  disabledReason: "removed" | "changed" | null;
};

export type ConnectorView = {
  id: string;
  name: string;
  key: string;
  host: string;
  // The full URL for administrators (a URL may carry a key); null for
  // other members.
  url: string | null;
  auth: { kind: AuthKind; header: string | null; hasSecret: boolean };
  enabled: boolean;
  agentIds: string[] | null;
  projectIds: string[] | null;
  server: { name: string | null; version: string | null } | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  tools: ConnectorToolView[];
  agentCount: number;
  createdAt: string;
};

const iso = (d: Date | null) => d?.toISOString() ?? null;
const hint = (annotations: Record<string, unknown> | null, name: string) => {
  const value = annotations?.[name];
  return typeof value === "boolean" ? value : null;
};

function toolView(row: ToolRow): ConnectorToolView {
  return {
    name: row.name,
    title: row.title,
    description: row.description,
    enabled: row.enabled,
    asksFirst: row.asksFirst,
    readOnlyHint: hint(row.annotations, "readOnlyHint"),
    destructiveHint: hint(row.annotations, "destructiveHint"),
    removed: row.removedAt !== null,
    disabledReason:
      (row.disabledReason as "removed" | "changed" | null) ?? null,
  };
}

function viewOf(
  row: ConnectorRow,
  tools: ToolRow[],
  agentCount: number,
  admin: boolean,
): ConnectorView {
  return {
    id: row.id,
    name: row.name,
    key: row.key,
    host: new URL(row.url).host,
    url: admin ? row.url : null,
    auth: {
      kind: row.authKind as AuthKind,
      header: row.authKind === "header" ? row.authHeader : null,
      hasSecret: row.secret !== null,
    },
    enabled: row.enabled,
    agentIds: row.agentIds,
    projectIds: row.projectIds,
    server: row.lastSuccessAt
      ? { name: row.serverName, version: row.serverVersion }
      : null,
    lastCheckedAt: iso(row.lastCheckedAt),
    lastSuccessAt: iso(row.lastSuccessAt),
    lastError: row.lastError,
    tools: tools
      .filter((t) => t.connectorId === row.id)
      .sort(
        (a, b) =>
          Number(a.removedAt !== null) - Number(b.removedAt !== null) ||
          a.name.localeCompare(b.name),
      )
      .map(toolView),
    agentCount,
    createdAt: row.createdAt.toISOString(),
  };
}

// The agents this person knows.
async function knownAgentIds(
  db: Database | Tx,
  userId: string,
  organizationId: string,
) {
  const rows = await db
    .select({ id: s.agent.id })
    .from(s.agent)
    .where(
      and(eq(s.agent.organizationId, organizationId), agentReadable(userId)),
    );
  return new Set(rows.map((r) => r.id));
}

async function viewsOf(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  rows: ConnectorRow[],
  admin: boolean,
) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const tools = await db
    .select()
    .from(s.connectorTool)
    .where(
      and(
        eq(s.connectorTool.organizationId, organizationId),
        inArray(s.connectorTool.connectorId, ids),
      ),
    );
  const counts = await db
    .select({
      connectorId: s.agentConnector.connectorId,
      n: sql<number>`count(*)::int`,
    })
    .from(s.agentConnector)
    .innerJoin(s.agent, eq(s.agent.id, s.agentConnector.agentId))
    .where(
      and(
        eq(s.agentConnector.organizationId, organizationId),
        inArray(s.agentConnector.connectorId, ids),
        agentReadable(userId),
      ),
    )
    .groupBy(s.agentConnector.connectorId);
  const count = new Map(counts.map((c) => [c.connectorId, Number(c.n)]));
  const projects = await readableProjectIds(db, userId, organizationId);
  const agents = await knownAgentIds(db, userId, organizationId);
  return rows.map((row) =>
    viewOf(
      {
        ...row,
        projectIds: row.projectIds?.filter((id) => projects.has(id)) ?? null,
        agentIds: row.agentIds?.filter((id) => agents.has(id)) ?? null,
      },
      tools,
      count.get(row.id) ?? 0,
      admin,
    ),
  );
}

// The organization's connectors, for any member: names, hosts and tools
// (which systems agents may be given). Secrets never; URLs for
// administrators only.
async function authorizeConnectors(
  db: Database | Tx,
  userId: string,
  organizationId: string,
) {
  const member = await authorize(db, userId, organizationId, "factory");
  if (!member.parts.work) throw partOffError("work");
  return member;
}

export async function listConnectors(
  db: Database,
  userId: string,
  organizationId: string,
) {
  const membership = await authorizeConnectors(db, userId, organizationId);
  const rows = await db
    .select()
    .from(s.connector)
    .where(
      and(
        eq(s.connector.organizationId, organizationId),
        connectorReadable(userId),
      ),
    )
    .orderBy(asc(s.connector.name));
  return viewsOf(db, userId, organizationId, rows, isAdmin(membership));
}

async function connectorView(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  connectorId: string,
) {
  const [row] = await db
    .select()
    .from(s.connector)
    .where(
      and(
        eq(s.connector.organizationId, organizationId),
        eq(s.connector.id, connectorId),
        connectorReadable(userId),
      ),
    );
  if (!row)
    throw new DomainError("not_found", tr("This connector no longer exists."));
  const [view] = await viewsOf(db, userId, organizationId, [row], true);
  return view!;
}

// ---------------------------------------------------------------- authority

async function requireAdmin(
  tx: Database | Tx,
  userId: string,
  organizationId: string,
) {
  const membership = await authorizeConnectors(tx, userId, organizationId);
  if (!isAdmin(membership))
    throw new DomainError(
      "forbidden",
      tr(
        "Only organization administrators connect outside systems and choose their tools.",
      ),
    );
  return membership;
}

async function lockConnector(
  tx: Tx,
  // Null: the worker, which refreshes every connector.
  userId: string | null,
  organizationId: string,
  connectorId: string,
) {
  const [row] = await tx
    .select()
    .from(s.connector)
    .where(
      and(
        eq(s.connector.organizationId, organizationId),
        eq(s.connector.id, connectorId),
        userId === null ? undefined : connectorReadable(userId),
      ),
    )
    .for("update");
  if (!row)
    throw new DomainError("not_found", tr("This connector no longer exists."));
  return row;
}

const target = (row: Pick<ConnectorRow, "id" | "name">) => ({
  type: "connector",
  id: row.id,
  label: row.name,
});

// ---------------------------------------------------------------- input

export type AuthInput =
  | { kind: "none" }
  | { kind: "bearer"; secret?: string }
  | { kind: "header"; header: string; secret?: string };

const KEY = /^[a-z][a-z0-9_]{1,23}$/;
const HEADER = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/;
// Headers the transport sets itself, or that would change what is asked.
const RESERVED_HEADERS = new Set([
  "accept",
  "content-type",
  "content-length",
  "host",
  "connection",
  "transfer-encoding",
  "user-agent",
  "mcp-session-id",
  "mcp-protocol-version",
  "cookie",
]);

function cleanName(name: string) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60)
    throw new DomainError(
      "validation",
      tr("Name the connector (at most 60 characters)."),
    );
  return trimmed;
}

export function keyFromName(name: string) {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
  return /^[a-z]/.test(base) && base.length >= 2
    ? base
    : `c_${base || "connector"}`.slice(0, 20);
}

async function freeKey(tx: Tx, organizationId: string, wanted: string) {
  const taken = new Set(
    (
      await tx
        .select({ key: s.connector.key })
        .from(s.connector)
        .where(eq(s.connector.organizationId, organizationId))
    ).map((r) => r.key),
  );
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; n < 100; n++) {
    const candidate = `${wanted.slice(0, 20)}_${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new DomainError("validation", tr("Choose another name."));
}

function cleanSecret(secret: string | undefined) {
  if (secret === undefined) return undefined;
  const trimmed = secret.trim();
  if (!trimmed || trimmed.length > 8192 || /[\r\n]/.test(trimmed))
    throw new DomainError(
      "validation",
      tr("Paste the token on one line (at most 8192 characters)."),
    );
  return trimmed;
}

function cleanHeader(header: string) {
  const trimmed = header.trim();
  if (!HEADER.test(trimmed) || RESERVED_HEADERS.has(trimmed.toLowerCase()))
    throw new DomainError(
      "validation",
      tr(
        "“{trimmed}” cannot carry the token. Use a header such as X-API-Key, or a bearer token.",
        { trimmed },
      ),
    );
  return trimmed.toLowerCase() === "authorization" ? "authorization" : trimmed;
}

async function validProjects(
  tx: Tx,
  organizationId: string,
  userId: string,
  projectIds: string[] | null | undefined,
  // The limits it has: the ones this person does not know of stay.
  current: string[] | null = null,
) {
  if (!projectIds?.length) return null;
  const readable = await readableProjectIds(tx, userId, organizationId);
  if (projectIds.some((id) => !readable.has(id)))
    throw new DomainError(
      "validation",
      tr("One of the chosen projects is unavailable."),
    );
  return [
    ...new Set([
      ...projectIds,
      ...(current?.filter((id) => !readable.has(id)) ?? []),
    ]),
  ];
}

async function validAgents(
  tx: Tx,
  organizationId: string,
  userId: string,
  agentIds: string[] | null | undefined,
  current: string[] | null = null,
) {
  if (!agentIds?.length) return null;
  const known = await knownAgentIds(tx, userId, organizationId);
  if (agentIds.some((id) => !known.has(id)))
    throw new DomainError(
      "validation",
      tr("One of the chosen agents is unavailable."),
    );
  return [
    ...new Set([
      ...agentIds,
      ...(current?.filter((id) => !known.has(id)) ?? []),
    ]),
  ];
}

// ---------------------------------------------------------------- commands

export type CreateConnectorInput = {
  organizationId: string;
  name: string;
  key?: string;
  url: string;
  auth: AuthInput;
  agentIds?: string[] | null;
  projectIds?: string[] | null;
};

export async function createConnector(
  db: Database,
  userId: string,
  input: CreateConnectorInput,
) {
  const name = cleanName(input.name);
  const url = destination(input.url);
  const secret =
    input.auth.kind === "none" ? undefined : cleanSecret(input.auth.secret);
  if (input.auth.kind !== "none" && !secret)
    throw new DomainError(
      "validation",
      tr("Paste the token, or choose no authentication."),
    );
  const header =
    input.auth.kind === "header" ? cleanHeader(input.auth.header) : null;
  if (input.key !== undefined && !KEY.test(input.key))
    throw new DomainError(
      "validation",
      tr(
        "Use 2 to 24 lowercase letters, digits or _ for the key, starting with a letter.",
      ),
    );
  return db.transaction(async (tx) => {
    await lock(tx, input.organizationId);
    await requireAdmin(tx, userId, input.organizationId);
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(s.connector)
      .where(eq(s.connector.organizationId, input.organizationId));
    if (Number(count?.n ?? 0) >= MAX_CONNECTORS)
      throw new DomainError(
        "validation",
        tr(
          "An organization has at most {limit} connectors. Remove one it no longer uses.",
          { limit: MAX_CONNECTORS },
        ),
      );
    if (secret) await assertCanStoreSecrets(tx);
    const key = await freeKey(
      tx,
      input.organizationId,
      input.key ?? keyFromName(name),
    );
    const id = `con_${randomBytes(12).toString("base64url")}`;
    const [row] = await tx
      .insert(s.connector)
      .values({
        id,
        organizationId: input.organizationId,
        name,
        key,
        url: url.href,
        authKind: input.auth.kind,
        authHeader: header,
        secret: secret
          ? encryptCredential(
              aad({ id, organizationId: input.organizationId }),
              secret,
            )
          : null,
        agentIds: await validAgents(
          tx,
          input.organizationId,
          userId,
          input.agentIds,
        ),
        projectIds: await validProjects(
          tx,
          input.organizationId,
          userId,
          input.projectIds,
        ),
        createdById: userId,
      })
      .returning();
    await recordAuditEvent(tx, {
      organizationId: input.organizationId,
      actor: { id: userId },
      action: "connector.created",
      target: target(row!),
      detail: { host: url.host, auth: input.auth.kind, key },
    });
    return connectorView(tx, userId, input.organizationId, row!.id);
  });
}

export type UpdateConnectorInput = {
  organizationId: string;
  connectorId: string;
  name?: string;
  url?: string;
  auth?: AuthInput;
  enabled?: boolean;
  agentIds?: string[] | null;
  projectIds?: string[] | null;
};

export async function updateConnector(
  db: Database,
  userId: string,
  input: UpdateConnectorInput,
) {
  const name = input.name === undefined ? undefined : cleanName(input.name);
  const url = input.url === undefined ? undefined : destination(input.url);
  const secret =
    input.auth && input.auth.kind !== "none"
      ? cleanSecret(input.auth.secret)
      : undefined;
  const header =
    input.auth?.kind === "header" ? cleanHeader(input.auth.header) : undefined;
  return db.transaction(async (tx) => {
    await lock(tx, input.organizationId);
    await requireAdmin(tx, userId, input.organizationId);
    const current = await lockConnector(
      tx,
      userId,
      input.organizationId,
      input.connectorId,
    );
    const authKind = input.auth?.kind ?? current.authKind;
    const moved =
      url !== undefined && url.origin !== new URL(current.url).origin;
    // A stored token goes only to the server it was entered for: moving
    // the connector to another origin needs the token again.
    let sealed = current.secret;
    if (authKind === "none") sealed = null;
    else if (secret) {
      await assertCanStoreSecrets(tx);
      sealed = encryptCredential(aad(current), secret);
    } else if (moved && current.secret)
      throw new DomainError(
        "validation",
        tr(
          "Enter the token again: a token is only sent to the server it was entered for.",
        ),
        undefined,
        "secret_required",
      );
    if (authKind !== "none" && !sealed)
      throw new DomainError(
        "validation",
        tr("Paste the token, or choose no authentication."),
      );
    const [row] = await tx
      .update(s.connector)
      .set({
        ...(name !== undefined && { name }),
        ...(url !== undefined && { url: url.href }),
        authKind,
        authHeader:
          authKind === "header" ? (header ?? current.authHeader) : null,
        secret: sealed,
        ...(input.enabled !== undefined && { enabled: input.enabled }),
        ...(input.agentIds !== undefined && {
          agentIds: await validAgents(
            tx,
            input.organizationId,
            userId,
            input.agentIds,
            current.agentIds,
          ),
        }),
        ...(input.projectIds !== undefined && {
          projectIds: await validProjects(
            tx,
            input.organizationId,
            userId,
            input.projectIds,
            current.projectIds,
          ),
        }),
        // A new server is checked again.
        ...(moved && { lastSuccessAt: null, serverName: null }),
        updatedAt: new Date(),
      })
      .where(eq(s.connector.id, current.id))
      .returning();
    await recordAuditEvent(tx, {
      organizationId: input.organizationId,
      actor: { id: userId },
      action: "connector.updated",
      target: target(row!),
      detail: {
        ...(name !== undefined &&
          name !== current.name && { name: { from: current.name, to: name } }),
        ...(url !== undefined &&
          url.href !== current.url && {
            host: { from: new URL(current.url).host, to: url.host },
          }),
        ...(input.auth && {
          auth: { from: current.authKind, to: authKind },
          tokenReplaced: Boolean(secret),
        }),
        ...(input.enabled !== undefined &&
          input.enabled !== current.enabled && { enabled: input.enabled }),
        ...(input.agentIds !== undefined && { agentIds: input.agentIds }),
        ...(input.projectIds !== undefined && { projectIds: input.projectIds }),
      },
    });
    return connectorView(tx, userId, input.organizationId, row!.id);
  });
}

// Removing a connector forgets its token, its tools and every assignment;
// its calls stay in the audit log under its name.
export async function deleteConnector(
  db: Database,
  userId: string,
  input: { organizationId: string; connectorId: string },
) {
  return db.transaction(async (tx) => {
    await lock(tx, input.organizationId);
    await requireAdmin(tx, userId, input.organizationId);
    const current = await lockConnector(
      tx,
      userId,
      input.organizationId,
      input.connectorId,
    );
    const assigned = await tx
      .select({ agentId: s.agentConnector.agentId })
      .from(s.agentConnector)
      .innerJoin(s.agent, eq(s.agent.id, s.agentConnector.agentId))
      .where(
        and(
          eq(s.agentConnector.organizationId, input.organizationId),
          eq(s.agentConnector.connectorId, current.id),
          agentReadable(userId),
        ),
      );
    // Its project is found from its row, which goes next.
    await recordAuditEvent(tx, {
      organizationId: input.organizationId,
      actor: { id: userId },
      action: "connector.removed",
      target: target(current),
      detail: {
        host: new URL(current.url).host,
        agents: assigned.map((a) => a.agentId),
      },
    });
    await tx
      .delete(s.connector)
      .where(
        and(
          eq(s.connector.organizationId, input.organizationId),
          eq(s.connector.id, current.id),
        ),
      );
    return { removed: true };
  });
}

// An administrator enables or disables a tool, or makes it ask a person
// first. A tool the server no longer lists cannot be enabled.
export async function setConnectorTool(
  db: Database,
  userId: string,
  input: {
    organizationId: string;
    connectorId: string;
    tool: string;
    enabled?: boolean;
    asksFirst?: boolean;
  },
) {
  return db.transaction(async (tx) => {
    await lock(tx, input.organizationId);
    await requireAdmin(tx, userId, input.organizationId);
    const connector = await lockConnector(
      tx,
      userId,
      input.organizationId,
      input.connectorId,
    );
    const [tool] = await tx
      .select()
      .from(s.connectorTool)
      .where(
        and(
          eq(s.connectorTool.organizationId, input.organizationId),
          eq(s.connectorTool.connectorId, connector.id),
          eq(s.connectorTool.name, input.tool),
        ),
      );
    if (!tool)
      throw new DomainError(
        "not_found",
        tr(
          "{connector} has no tool “{tool}”. Test the connection to refresh its tools.",
          { connector: connector.name, tool: input.tool },
        ),
      );
    if (input.enabled && tool.removedAt)
      throw new DomainError(
        "conflict",
        tr("{connector} no longer offers “{tool}”.", {
          connector: connector.name,
          tool: tool.name,
        }),
      );
    const enabled = input.enabled ?? tool.enabled;
    const asksFirst = input.asksFirst ?? tool.asksFirst;
    if (enabled === tool.enabled && asksFirst === tool.asksFirst)
      return connectorView(tx, userId, input.organizationId, connector.id);
    await tx
      .update(s.connectorTool)
      .set({
        enabled,
        asksFirst,
        ...(enabled && { disabledReason: null }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(s.connectorTool.connectorId, connector.id),
          eq(s.connectorTool.name, tool.name),
        ),
      );
    await recordAuditEvent(tx, {
      organizationId: input.organizationId,
      actor: { id: userId },
      action: "connector.tool_changed",
      target: target(connector),
      detail: {
        tool: tool.name,
        ...(enabled !== tool.enabled && { enabled }),
        ...(asksFirst !== tool.asksFirst && { asksFirst }),
      },
    });
    return connectorView(tx, userId, input.organizationId, connector.id);
  });
}

// ---------------------------------------------------------------- tool lists

export function definitionHash(tool: McpTool) {
  return createHash("sha256")
    .update(
      JSON.stringify([tool.name, tool.description, tool.inputSchema ?? {}]),
    )
    .digest("hex");
}

export function endpointOf(
  row: ConnectorRow,
  options: { timeoutMs: number; maxResponseBytes: number } & ConnectorNetwork,
): McpEndpoint {
  return {
    url: row.url,
    auth: authOf(row),
    policy: { ...connectorEgressPolicy(), resolve: options.resolve },
    timeoutMs: options.timeoutMs,
    maxResponseBytes: options.maxResponseBytes,
    clientVersion: serverVersion(),
  };
}

export type RefreshResult =
  | { ok: true; tools: number; added: string[]; removed: string[] }
  | { ok: false; error: string; failure: string };

// Lists the server's tools (outside any transaction) and records them:
// new tools start disabled, a tool no longer listed is disabled, an enabled
// tool whose definition changed is disabled until an administrator looks
// again. A failed listing changes no tool: an outage never undoes choices.
export async function refreshConnectorTools(
  db: Database,
  organizationId: string,
  connectorId: string,
  options: ConnectorNetwork & { now?: Date } = {},
): Promise<RefreshResult> {
  const [row] = await db
    .select()
    .from(s.connector)
    .where(
      and(
        eq(s.connector.organizationId, organizationId),
        eq(s.connector.id, connectorId),
      ),
    );
  if (!row)
    throw new DomainError("not_found", tr("This connector no longer exists."));
  let listed: McpTool[] | undefined;
  let info: Awaited<ReturnType<McpConnection["initialize"]>> | undefined;
  let failure: ConnectorError | undefined;
  const connection = new McpConnection(
    endpointOf(row, {
      timeoutMs: LIST_TIMEOUT_MS,
      maxResponseBytes: LIST_MAX_BYTES,
      resolve: options.resolve,
    }),
  );
  try {
    info = await connection.initialize();
    listed = await connection.listTools();
  } catch (error) {
    if (!(error instanceof ConnectorError)) throw error;
    failure = error;
  } finally {
    await connection.close();
  }
  const now = options.now ?? new Date();
  return db.transaction(async (tx) => {
    await lock(tx, organizationId);
    const [current] = await tx
      .select()
      .from(s.connector)
      .where(
        and(
          eq(s.connector.organizationId, organizationId),
          eq(s.connector.id, connectorId),
        ),
      )
      .for("update");
    // Removed, or pointed elsewhere while we listed: this answer is stale.
    if (current?.url !== row.url || current.secret !== row.secret)
      return {
        ok: false as const,
        failure: "stale",
        error: tr(
          "The connector changed while its tools were listed. Test it again.",
        ),
      };
    if (failure || !listed) {
      await tx
        .update(s.connector)
        .set({
          lastCheckedAt: now,
          lastError: failure?.message ?? "The server did not list its tools.",
          refreshLeaseUntil: null,
        })
        .where(eq(s.connector.id, current.id));
      return {
        ok: false as const,
        failure: failure?.failure ?? "protocol",
        error: failure?.message ?? tr("The server did not list its tools."),
      };
    }
    const known = await tx
      .select()
      .from(s.connectorTool)
      .where(
        and(
          eq(s.connectorTool.organizationId, organizationId),
          eq(s.connectorTool.connectorId, current.id),
        ),
      );
    const byName = new Map(known.map((t) => [t.name, t]));
    const seen = new Set<string>();
    const added: string[] = [];
    for (const tool of listed) {
      if (seen.has(tool.name)) continue;
      seen.add(tool.name);
      const hash = definitionHash(tool);
      const previous = byName.get(tool.name);
      const values = {
        title: tool.title ?? null,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations ?? null,
        definitionHash: hash,
      };
      if (!previous) {
        added.push(tool.name);
        await tx.insert(s.connectorTool).values({
          connectorId: current.id,
          organizationId,
          name: tool.name,
          ...values,
        });
        continue;
      }
      const changed = previous.definitionHash !== hash;
      if (!changed && !previous.removedAt) continue;
      await tx
        .update(s.connectorTool)
        .set({
          ...values,
          removedAt: null,
          // Back after it disappeared: it stays disabled ("removed")
          // until an administrator enables it again.
          ...(changed &&
            previous.enabled && { enabled: false, disabledReason: "changed" }),
          updatedAt: now,
        })
        .where(
          and(
            eq(s.connectorTool.connectorId, current.id),
            eq(s.connectorTool.name, tool.name),
          ),
        );
    }
    const removed = known.filter((t) => !seen.has(t.name) && !t.removedAt);
    if (removed.length)
      await tx
        .update(s.connectorTool)
        .set({
          removedAt: now,
          enabled: false,
          disabledReason: sql`case when ${s.connectorTool.enabled} then 'removed' else ${s.connectorTool.disabledReason} end`,
          updatedAt: now,
        })
        .where(
          and(
            eq(s.connectorTool.connectorId, current.id),
            inArray(
              s.connectorTool.name,
              removed.map((t) => t.name),
            ),
          ),
        );
    await tx
      .update(s.connector)
      .set({
        lastCheckedAt: now,
        lastSuccessAt: now,
        lastError: null,
        serverName: info?.name ?? null,
        serverVersion: info?.version ?? null,
        protocolVersion: info?.protocolVersion ?? null,
        refreshLeaseUntil: null,
      })
      .where(eq(s.connector.id, current.id));
    return {
      ok: true as const,
      tools: seen.size,
      added,
      removed: removed.map((t) => t.name),
    };
  });
}

// An administrator tests the connection: the server's tools, refreshed.
export async function testConnector(
  db: Database,
  userId: string,
  input: { organizationId: string; connectorId: string },
  network: ConnectorNetwork = {},
) {
  await requireAdmin(db, userId, input.organizationId);
  const result = await refreshConnectorTools(
    db,
    input.organizationId,
    input.connectorId,
    network,
  );
  return {
    result,
    connector: await connectorView(
      db,
      userId,
      input.organizationId,
      input.connectorId,
    ),
  };
}

// The worker refreshes tool lists every few hours, a few connectors at a
// time, each under a lease so two workers never list the same one.
export async function refreshDueConnectors(
  db: Database,
  options: { limit?: number; now?: Date } & ConnectorNetwork = {},
) {
  const now = options.now ?? new Date();
  const due = await db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: s.connector.id,
        organizationId: s.connector.organizationId,
      })
      .from(s.connector)
      .where(
        and(
          partOn(s.connector.organizationId, "work"),
          partOn(s.connector.organizationId, "factory"),
          eq(s.connector.enabled, true),
          or(
            isNull(s.connector.lastCheckedAt),
            lt(
              s.connector.lastCheckedAt,
              new Date(now.getTime() - REFRESH_EVERY_MS),
            ),
          ),
          or(
            isNull(s.connector.refreshLeaseUntil),
            lt(s.connector.refreshLeaseUntil, now),
          ),
        ),
      )
      .orderBy(sql`${s.connector.lastCheckedAt} asc nulls first`)
      .limit(options.limit ?? 5)
      .for("update", { skipLocked: true });
    if (rows.length)
      await tx
        .update(s.connector)
        .set({
          refreshLeaseUntil: new Date(now.getTime() + REFRESH_LEASE_MS),
        })
        .where(
          inArray(
            s.connector.id,
            rows.map((r) => r.id),
          ),
        );
    return rows;
  });
  let refreshed = 0;
  let failed = 0;
  for (const row of due) {
    const result = await refreshConnectorTools(
      db,
      row.organizationId,
      row.id,
      options,
    ).catch(() => ({ ok: false }) as const);
    if (result.ok) refreshed++;
    else failed++;
  }
  return { claimed: due.length, refreshed, failed };
}

// ---------------------------------------------------------------- agents

async function agentRow(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  agentId: string,
) {
  const [row] = await db
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        eq(s.agent.id, agentId),
        agentReadable(userId),
      ),
    );
  if (!row)
    throw new DomainError("not_found", tr("This agent does not exist."));
  return row;
}

export type AgentConnectorView = {
  id: string;
  name: string;
  key: string;
  host: string;
  enabled: boolean;
  assigned: boolean;
  // The administrator's restrictions admit this agent.
  admitted: boolean;
  tools: { name: string; asksFirst: boolean }[];
};

// The connectors an agent has, and (for its owner) the ones it could be
// given. Any member may see what an agent can reach.
export async function listAgentConnectors(
  db: Database,
  userId: string,
  input: { organizationId: string; agentId: string },
) {
  await authorizeConnectors(db, userId, input.organizationId);
  const agent = await agentRow(db, userId, input.organizationId, input.agentId);
  const rows = await db
    .select()
    .from(s.connector)
    .where(
      and(
        eq(s.connector.organizationId, input.organizationId),
        connectorReadable(userId),
      ),
    )
    .orderBy(asc(s.connector.name));
  const assigned = new Set(
    (
      await db
        .select({ connectorId: s.agentConnector.connectorId })
        .from(s.agentConnector)
        .where(
          and(
            eq(s.agentConnector.organizationId, input.organizationId),
            eq(s.agentConnector.agentId, agent.id),
          ),
        )
    ).map((r) => r.connectorId),
  );
  const tools = rows.length
    ? await db
        .select({
          connectorId: s.connectorTool.connectorId,
          name: s.connectorTool.name,
          asksFirst: s.connectorTool.asksFirst,
        })
        .from(s.connectorTool)
        .where(
          and(
            eq(s.connectorTool.organizationId, input.organizationId),
            eq(s.connectorTool.enabled, true),
          ),
        )
        .orderBy(asc(s.connectorTool.name))
    : [];
  const owner = agent.ownerId === userId;
  return {
    usesConnectors: agentUsesConnectors(agent.kind),
    connectors: rows
      .filter((row) => owner || assigned.has(row.id))
      .map((row): AgentConnectorView => ({
        id: row.id,
        name: row.name,
        key: row.key,
        host: new URL(row.url).host,
        enabled: row.enabled,
        assigned: assigned.has(row.id),
        admitted: connectorAdmits(row, agent),
        tools: tools
          .filter((t) => t.connectorId === row.id)
          .map((t) => ({ name: t.name, asksFirst: t.asksFirst })),
      })),
  };
}

// The owner gives their agent connectors (and takes them away). Only
// connectors the organization offers to this agent; only agents that work
// in Lictory.
export async function setAgentConnectors(
  db: Database,
  userId: string,
  input: { organizationId: string; agentId: string; connectorIds: string[] },
) {
  const wanted = [...new Set(input.connectorIds)];
  return db.transaction(async (tx) => {
    await lock(tx, input.organizationId);
    await authorizeConnectors(tx, userId, input.organizationId);
    const agent = await agentRow(
      tx,
      userId,
      input.organizationId,
      input.agentId,
    );
    if (agent.ownerId !== userId)
      throw new DomainError(
        "forbidden",
        tr("Only the agent's owner gives it connectors."),
      );
    if (agent.archivedAt)
      throw new DomainError(
        "conflict",
        tr("Restore this agent before changing it."),
      );
    if (!agentUsesConnectors(agent.kind))
      throw new DomainError(
        "validation",
        tr(
          "Only agents that work in Lictory use connectors. Agents on machines and external agents configure their own MCP servers.",
        ),
      );
    const rows = wanted.length
      ? await tx
          .select()
          .from(s.connector)
          .where(
            and(
              eq(s.connector.organizationId, input.organizationId),
              inArray(s.connector.id, wanted),
              connectorReadable(userId),
            ),
          )
      : [];
    if (rows.length !== wanted.length)
      throw new DomainError(
        "validation",
        tr("One of the chosen connectors is unavailable."),
      );
    // One the owner cannot see any more is left as it is.
    const current = await tx
      .select({ connectorId: s.agentConnector.connectorId })
      .from(s.agentConnector)
      .innerJoin(s.connector, eq(s.connector.id, s.agentConnector.connectorId))
      .where(
        and(
          eq(s.agentConnector.organizationId, input.organizationId),
          eq(s.agentConnector.agentId, agent.id),
          connectorReadable(userId),
        ),
      );
    const had = new Set(current.map((c) => c.connectorId));
    const adding = rows.filter((r) => !had.has(r.id));
    for (const row of adding)
      if (!connectorAdmits(row, agent))
        throw new DomainError(
          "forbidden",
          tr(
            "An administrator limited {connector} to other agents or projects.",
            { connector: row.name },
          ),
        );
    const removing = [...had].filter((id) => !wanted.includes(id));
    if (removing.length)
      await tx
        .delete(s.agentConnector)
        .where(
          and(
            eq(s.agentConnector.organizationId, input.organizationId),
            eq(s.agentConnector.agentId, agent.id),
            inArray(s.agentConnector.connectorId, removing),
          ),
        );
    if (adding.length)
      await tx.insert(s.agentConnector).values(
        adding.map((row) => ({
          agentId: agent.id,
          connectorId: row.id,
          organizationId: input.organizationId,
          assignedById: userId,
        })),
      );
    if (adding.length || removing.length)
      await recordAuditEvent(tx, {
        organizationId: input.organizationId,
        actor: { id: userId },
        action: "agent.connectors_changed",
        target: { type: "agent", id: agent.id, label: `@${agent.handle}` },
        detail: {
          added: adding.map((r) => r.name),
          removed: removing,
        },
      });
    return { connectorIds: wanted };
  });
}
