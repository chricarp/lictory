import { and, asc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { textProviders } from "@lictory/core/contracts/ai-provider";
import { aiProvider } from "@lictory/core/ai/provider-settings";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent, type AuditRecord } from "@lictory/core/domain/audit";
import { agentReadable } from "@lictory/core/domain/project-access";
import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  lock,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  factoryWrite,
  present,
  projectAgent,
} from "@lictory/core/factory/store";
import { writeDirectoryProjection } from "@lictory/core/domain/projections";
import {
  canServeWork,
  installation,
  installationId,
  isInstallation,
  machineAccess,
} from "@lictory/core/gateway/models";
import { closeBreaker } from "@lictory/core/gateway/breaker";
import { wakeWaiting } from "@lictory/core/gateway/budgets";
import {
  askProvider,
  recheck,
  type Checked,
} from "@lictory/core/gateway/checks";
import {
  fitProblem,
  type AgentRow,
  type ConnectionRow,
} from "@lictory/core/gateway/choice";
import { toolOf } from "@lictory/core/factory/machines/base";
import { oneOwner } from "@lictory/core/gateway/grant";
import {
  encryptSecret,
  endpointOf,
  hostProblem,
  secretProblem,
} from "@lictory/core/gateway/providers";
import { signOut } from "@lictory/core/gateway/sign-ins";
import { networkOf, urlProblem } from "@lictory/core/gateway/upstream";
import { derivedCredentialsKeyInProduction } from "@lictory/core/lib/credentials";
import type { ModelChoice } from "@lictory/machine-protocol/events";
import { priceOf } from "@lictory/machine-protocol/prices";
import {
  codingToolIds,
  codingTools,
  pastGateway,
  providerFacts,
  type CodingTool,
  type ModelEntry,
  type ModelPrice,
  type ModelProvider,
  type ModelWire,
} from "@lictory/machine-protocol/profiles";
import type { SignInState } from "@lictory/machine-protocol/sign-ins";
import { tr } from "@lictory/core/i18n/text";

// Whose models an organization's agents use. Administrators connect the
// organization's; anyone may connect their own, which serves only work they
// start and steer themselves. A key is encrypted at rest and never returned.

const MAX_CONNECTIONS = 100;

const invalid = (problem: string | null) => {
  if (problem) throw new DomainError("validation", problem);
};
const notFound = () =>
  new DomainError("not_found", tr("This model connection no longer exists."));
const nameTaken = (error: unknown): never => {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  if ((cause as { code?: string }).code === "23505")
    throw new DomainError(
      "conflict",
      tr("Another model connection uses this name. Choose another."),
    );
  throw error;
};

// ------------------------------------------------------------------ views

export type ModelView = {
  id: string;
  label: string | null;
  // Dollars per million tokens. Null: unknown, which is never zero.
  price: { input: number; cachedInput: number | null; output: number } | null;
  // Somebody entered it, or the provider named it; otherwise it is the
  // vendor's list price.
  ownPrice: boolean;
};
export type PlanSignInView = {
  runnerId: string;
  machine: string;
  // `none`: nobody is signed in there.
  state: SignInState | "none";
  // Somebody signed out, and the machine has not heard of it yet.
  leaving: boolean;
  account: string | null;
  until: string | null;
  problem: string | null;
};
export type ModelConnectionView = {
  id: string;
  name: string;
  // Null: the organization's.
  owner: { id: string; name: string } | null;
  installation: boolean;
  workModel: string | null;
  canServeWork: boolean;
  enabled: boolean;
  // Why it does not work, in plain words, or null.
  problem: string | null;
  checkedAt: string | null;
  // Agents that name it.
  agents: { id: string; name: string }[];
  steps: ("change" | "check" | "remove" | "sign_out")[];
  // Null for a colleague's own connection, of which only the name is shown.
  provider: ModelProvider | null;
  providerLabel: string | null;
  codingTool: CodingTool | null;
  compatibleTools: CodingTool[];
  models: ModelView[];
  // For whoever may change it.
  settings: {
    baseUrl: string | null;
    wires: ModelWire[];
    hasKey: boolean;
  } | null;
  // Members can see whether a shared plan is usable without seeing accounts.
  signedIn: boolean;
  // Machine details are only for people who manage the plan.
  signIns: PlanSignInView[] | null;
};

const dollars = (micro: number) => micro / 1e6;
function modelView(connection: ConnectionRow, entry: ModelEntry): ModelView {
  const price: ModelPrice | undefined = priceOf(connection, entry.id);
  return {
    id: entry.id,
    label: entry.label ?? null,
    ownPrice: entry.price !== undefined,
    price: price
      ? {
          input: dollars(price.input),
          cachedInput:
            price.cachedInput === undefined ? null : dollars(price.cachedInput),
          output: dollars(price.output),
        }
      : null,
  };
}

type Viewer = { userId: string; admin: boolean };
const mayChange = (viewer: Viewer, row: ConnectionRow) =>
  row.ownerId === null ? viewer.admin : row.ownerId === viewer.userId;
function stepsOf(
  viewer: Viewer,
  row: ConnectionRow,
): ModelConnectionView["steps"] {
  const plan = row.provider === "plan";
  if (mayChange(viewer, row))
    return [
      "change",
      ...(plan ? (["sign_out"] as const) : (["check"] as const)),
      "remove",
    ];
  // An administrator ends a colleague's own one, and changes nothing in it.
  return viewer.admin
    ? [...(plan ? (["sign_out"] as const) : []), "remove"]
    : [];
}

async function viewsOf(
  db: Database | Tx,
  organizationId: string,
  viewer: Viewer,
  connectionId?: string,
): Promise<ModelConnectionView[]> {
  const rows = await db
    .select({ row: s.modelConnection, owner: s.user.name, breaker: s.breaker })
    .from(s.modelConnection)
    .leftJoin(s.user, eq(s.user.id, s.modelConnection.ownerId))
    .leftJoin(
      s.breaker,
      and(
        eq(s.breaker.organizationId, organizationId),
        eq(s.breaker.kind, "model"),
        eq(s.breaker.key, s.modelConnection.id),
      ),
    )
    .where(
      and(
        eq(s.modelConnection.organizationId, organizationId),
        isNull(s.modelConnection.removedAt),
        connectionId ? eq(s.modelConnection.id, connectionId) : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${s.modelConnection.name})`));
  const config = aiProvider();
  const shared =
    config && installation(organizationId, await machineAccess(db), config);
  if (shared && (!connectionId || connectionId === shared.id)) {
    const [breaker] = await db
      .select()
      .from(s.breaker)
      .where(
        and(
          eq(s.breaker.organizationId, organizationId),
          eq(s.breaker.kind, "model"),
          eq(s.breaker.key, shared.id),
        ),
      );
    if (!rows.some(({ row }) => row.workModel))
      shared.workModel = shared.models[0]!.id;
    rows.unshift({ row: shared, owner: null, breaker: breaker ?? null });
  }
  const visible = rows.filter(
    ({ row }) => row.ownerId === null || stepsOf(viewer, row).length > 0,
  );
  const agents = await db
    .select({
      id: s.agent.id,
      name: s.agent.name,
      connectionId: s.agent.modelConnectionId,
    })
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        isNull(s.agent.archivedAt),
        sql`${s.agent.modelConnectionId} is not null`,
        agentReadable(viewer.userId),
      ),
    )
    .orderBy(asc(s.agent.name));
  const plans = visible.some(({ row }) => row.provider === "plan");
  const machines = plans ? await machinesOf(db, organizationId) : [];
  const signIns = plans
    ? await db
        .select()
        .from(s.machineSignIn)
        .where(eq(s.machineSignIn.organizationId, organizationId))
    : [];
  return visible.map(({ row, owner, breaker }) => {
    const theirs = row.ownerId !== null && row.ownerId !== viewer.userId;
    const facts = providerFacts[row.provider];
    return {
      id: row.id,
      name: row.name,
      owner: row.ownerId
        ? { id: row.ownerId, name: owner ?? tr("Former member") }
        : null,
      enabled: row.enabled,
      problem: row.problem ?? (breaker?.until ? breaker.text : null),
      checkedAt: row.checkedAt?.toISOString() ?? null,
      agents: agents
        .filter((a) => a.connectionId === row.id)
        .map(({ id, name }) => ({ id, name })),
      installation: isInstallation(row),
      workModel: row.workModel,
      canServeWork: isInstallation(row) || canServeWork(row),
      steps: isInstallation(row) ? [] : stepsOf(viewer, row),
      provider: theirs ? null : row.provider,
      providerLabel: theirs
        ? null
        : isInstallation(row) && config
          ? tr(textProviders[config.provider].label)
          : row.provider === "plan" && row.codingTool
            ? (codingTools[row.codingTool].plan?.label ?? facts.label)
            : facts.label,
      codingTool: theirs ? null : row.codingTool,
      compatibleTools:
        theirs || !row.enabled
          ? []
          : codingToolIds.filter((tool) =>
              pastGateway(row.provider)
                ? row.codingTool === tool
                : codingTools[tool].wires.some((w) => row.wires.includes(w)),
            ),
      models: theirs ? [] : row.models.map((m) => modelView(row, m)),
      settings:
        !isInstallation(row) && mayChange(viewer, row)
          ? {
              baseUrl: row.baseUrl,
              wires: row.wires,
              hasKey: row.secret !== null,
            }
          : null,
      signedIn:
        !theirs &&
        row.provider === "plan" &&
        signIns.some(
          (s) =>
            s.connectionId === row.id &&
            s.state === "signed_in" &&
            !s.leaving &&
            (!s.until || s.until > new Date()) &&
            machines.some((m) => m.id === s.runnerId),
        ),
      signIns:
        row.provider === "plan" && stepsOf(viewer, row).length
          ? machines.flatMap((machine): PlanSignInView[] => {
              if (
                row.ownerId &&
                machine.ownerId &&
                row.ownerId !== machine.ownerId
              )
                return [];
              const found = signIns.find(
                (x) => x.connectionId === row.id && x.runnerId === machine.id,
              );
              // Where one could sign in matters only to whoever may.
              if (
                !found &&
                (theirs || !machine.tools.includes(row.codingTool!))
              )
                return [];
              const over = !!found?.until && found.until <= new Date();
              return [
                {
                  runnerId: machine.id,
                  machine: machine.name,
                  state: found ? (over ? "ended" : found.state) : "none",
                  leaving: found?.leaving ?? false,
                  account: theirs ? null : (found?.account ?? null),
                  until: found?.until?.toISOString() ?? null,
                  problem: found?.problem ?? null,
                },
              ];
            })
          : null,
    };
  });
}
async function machinesOf(db: Database | Tx, organizationId: string) {
  const rows = await db
    .select({
      id: s.runner.id,
      name: s.runner.name,
      report: s.runner.report,
      ownerId: s.runner.ownerId,
    })
    .from(s.runner)
    .where(
      and(
        eq(s.runner.organizationId, organizationId),
        eq(s.runner.protocol, 2),
        isNull(s.runner.revokedAt),
      ),
    )
    .orderBy(asc(s.runner.name));
  return rows.map(({ report, ...row }) => ({
    ...row,
    tools: (report?.harnesses ?? []).map((h): string => h.id),
  }));
}

const viewer = async (
  db: Database | Tx,
  userId: string,
  organizationId: string,
): Promise<Viewer> => ({
  userId,
  admin: isAdmin(await authorize(db, userId, organizationId)),
});

// The organization's connections and the reader's own. An administrator also
// sees that a colleague has one, and can remove it.
export async function listModelConnections(
  db: Database,
  userId: string,
  organizationId: string,
): Promise<ModelConnectionView[]> {
  return viewsOf(db, organizationId, await viewer(db, userId, organizationId));
}
const oneView = async (
  tx: Database | Tx,
  who: Viewer,
  row: Pick<ConnectionRow, "id" | "organizationId">,
) => {
  const [view] = await viewsOf(tx, row.organizationId, who, row.id);
  if (!view) throw notFound();
  return view;
};

// ------------------------------------------------------------------ input

export type ModelConnectionSettings = {
  baseUrl?: string | null;
  // Empty: all the provider has, or for a server of one's own what it turns
  // out to speak.
  wires?: ModelWire[];
  // The first is what an agent without a model gets. Empty: the best of
  // those the provider lists.
  models?: ModelEntry[];
};
export type NewModelConnection = ModelConnectionSettings & {
  organizationId: string;
  name: string;
  // One's own, or the organization's.
  personal: boolean;
  provider: ModelProvider;
  codingTool?: CodingTool | null;
  key?: string;
};
type Definition = Pick<
  ConnectionRow,
  | "name"
  | "ownerId"
  | "provider"
  | "codingTool"
  | "wires"
  | "baseUrl"
  | "models"
>;

function requireKind(who: Viewer, ownerId: string | null) {
  if (ownerId === null && !who.admin)
    throw new DomainError(
      "forbidden",
      tr(
        "Only organization administrators connect models for the organization. You can connect your own.",
      ),
    );
}

// Everything about a connection that does not need the provider.
function checked(input: Definition): Definition {
  const { provider } = input;
  const facts = providerFacts[provider];
  const name = input.name.trim();
  if (!name || name.length > 80)
    invalid(tr("Name the connection (at most 80 characters)."));
  if (new Set(input.models.map((m) => m.id)).size < input.models.length)
    invalid(tr("A model is listed twice. Remove one of them."));
  if (provider === "tool-token")
    invalid(
      tr(
        "A coding tool's own token would be readable by the agent. Use an API key, or sign in to a plan on a machine.",
      ),
    );
  if (provider === "plan") {
    if (!input.codingTool)
      throw new DomainError(
        "validation",
        tr("Choose the coding agent this plan is for."),
      );
    const { label, plan } = codingTools[input.codingTool];
    if (!plan)
      throw new DomainError(
        "validation",
        tr("{tool} has no plan to sign in to. Use an API key.", {
          tool: label,
        }),
      );
    if (!plan.shared && input.ownerId === null)
      invalid(
        tr(
          "A {plan} belongs to one person. Connect it as your own, or use an API key for shared work.",
          { plan: plan.label },
        ),
      );
    return { ...input, name, wires: [], baseUrl: null, models: [] };
  }
  if (input.codingTool) invalid(tr("Only a plan belongs to one coding agent."));
  const baseUrl = present(input.baseUrl);
  if (baseUrl) invalid(urlProblem(baseUrl, networkOf(input.ownerId !== null)));
  invalid(hostProblem(provider, baseUrl));
  const other = input.wires.find((w) => !facts.wires.includes(w));
  if (other)
    invalid(
      tr("{provider} does not speak {protocol}.", {
        provider: facts.label,
        protocol: other,
      }),
    );
  const known = provider === "self-hosted" ? [] : [...facts.wires];
  return {
    ...input,
    name,
    baseUrl,
    wires: input.wires.length ? input.wires : known,
  };
}
function cleanKey(provider: ModelProvider, key: string | undefined) {
  const trimmed = key?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 8192)
    invalid(tr("This key is too long. Copy it again."));
  if (provider === "plan")
    invalid(tr("A plan has no key to enter. Sign in on a machine."));
  invalid(secretProblem(provider, trimmed));
  return trimmed;
}
// See connectors: without its own key an installation stores no new secrets.
async function assertCanStoreSecrets(db: Database | Tx) {
  if (!derivedCredentialsKeyInProduction(process.env)) return;
  const [stored] = await db
    .select({ id: s.modelConnection.id })
    .from(s.modelConnection)
    .where(sql`${s.modelConnection.secret} is not null`)
    .limit(1);
  if (!stored)
    throw new DomainError(
      "unavailable",
      tr(
        "Model keys cannot be stored: DELIVERY_CREDENTIALS_KEY is not set. An operator must set it and restart Lictory (see docs/operations/configuration.md).",
      ),
    );
}
const refusedBy = (row: Definition, problem: string) =>
  new DomainError(
    "validation",
    tr("{provider} cannot be used like this. {problem}", {
      provider: providerFacts[row.provider].label,
      problem,
    }),
    undefined,
    "provider_refused",
  );

const target = (row: Pick<ConnectionRow, "id" | "name">) => ({
  type: "model_connection",
  id: row.id,
  label: row.name,
});
const audited = (row: Definition) => ({
  provider: row.provider,
  personal: row.ownerId !== null,
  ...(row.codingTool && { codingTool: row.codingTool }),
  ...(row.baseUrl && { host: new URL(row.baseUrl).host }),
  models: row.models.map((m) => m.id),
});
const audit = (
  tx: Tx,
  userId: string,
  action: AuditRecord["action"],
  row: ConnectionRow,
  detail: Record<string, unknown> = {},
) =>
  recordAuditEvent(tx, {
    organizationId: row.organizationId,
    actor: { id: userId },
    action,
    target: target(row),
    detail,
  });

// ---------------------------------------------------------------- changes

// What the provider refuses leaves nothing behind but its reason.
export async function connectModel(
  db: Database,
  userId: string,
  input: NewModelConnection,
): Promise<ModelConnectionView> {
  const { organizationId, provider } = input;
  const ownerId = input.personal ? userId : null;
  requireKind(await viewer(db, userId, organizationId), ownerId);
  const definition = checked({
    name: input.name,
    ownerId,
    provider,
    codingTool: input.codingTool ?? null,
    wires: input.wires ?? [],
    baseUrl: input.baseUrl ?? null,
    models: input.models ?? [],
  });
  const key = cleanKey(provider, input.key);
  if (!key && providerFacts[provider].secret === "required")
    invalid(
      tr("Enter the {secretHint}.", {
        secretHint: providerFacts[provider].secretHint,
      }),
    );
  if (key) await assertCanStoreSecrets(db);
  const id = crypto.randomUUID();
  const now = new Date();
  const row: ConnectionRow = {
    ...definition,
    id,
    organizationId,
    secret: key ? encryptSecret({ id, organizationId }, key) : null,
    workModel: null,
    enabled: true,
    problem: null,
    checkedAt: null,
    createdById: userId,
    createdAt: now,
    updatedAt: now,
    removedAt: null,
  };
  if (!pastGateway(provider)) {
    const answer = await askProvider(endpointOf(row), row, true);
    if (answer.problem) throw refusedBy(row, answer.problem);
    Object.assign(row, {
      wires: answer.wires,
      models: answer.models,
      checkedAt: new Date(),
    });
  }
  return factoryWrite(db, organizationId, async (tx) => {
    const who = await viewer(tx, userId, organizationId);
    requireKind(who, ownerId);
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(s.modelConnection)
      .where(
        and(
          eq(s.modelConnection.organizationId, organizationId),
          isNull(s.modelConnection.removedAt),
        ),
      );
    if (n >= MAX_CONNECTIONS)
      throw new DomainError(
        "conflict",
        tr(
          "An organization has at most {limit} model connections. Remove one first.",
          { limit: MAX_CONNECTIONS },
        ),
      );
    await tx.insert(s.modelConnection).values(row);
    await audit(tx, userId, "model_connection.added", row, audited(row));
    // Agents that had no model may have one now.
    await wakeWaiting(tx, organizationId);
    return oneView(tx, who, row);
  }).catch(nameTaken);
}

async function readRow(
  db: Database | Tx,
  organizationId: string,
  connectionId: string,
  lock = false,
): Promise<ConnectionRow> {
  const query = db
    .select()
    .from(s.modelConnection)
    .where(
      and(
        eq(s.modelConnection.id, connectionId),
        eq(s.modelConnection.organizationId, organizationId),
        isNull(s.modelConnection.removedAt),
      ),
    );
  const [row] = await (lock ? query.for("update") : query);
  if (!row) throw notFound();
  return row;
}
// Lock before the agent, in the same order as connection removal.
export async function lockAgentConnection(
  tx: Tx,
  organizationId: string,
  userId: string,
  connectionId: string | null | undefined,
) {
  if (!connectionId) return null;
  if (connectionId === installationId(organizationId)) {
    const shared = installation(organizationId, await machineAccess(tx));
    if (!shared?.enabled) throw notFound();
    return shared;
  }
  const row = await readRow(tx, organizationId, connectionId, true);
  if (row.ownerId !== null && row.ownerId !== userId) throw notFound();
  return row;
}
// A colleague's own connection does not exist for others, except that an
// administrator can end it.
function requireStep(
  who: Viewer,
  row: ConnectionRow,
  step: ModelConnectionView["steps"][number],
) {
  const steps = stepsOf(who, row);
  if (steps.includes(step)) return;
  if (row.ownerId !== null && !steps.length) throw notFound();
  if (row.ownerId === null && !who.admin)
    throw new DomainError(
      "forbidden",
      tr(
        "Only organization administrators change the organization's model connections.",
      ),
    );
  throw step === "check"
    ? new DomainError(
        "validation",
        tr("Only the machine it is signed in on can check a plan."),
      )
    : new DomainError(
        "forbidden",
        tr("Only its owner can do this. You can remove it."),
      );
}

// Agents of projects hidden from the person hold nothing back: they stop with
// the reason, as when a colleague's own connection is ended.
const agentsNaming = (tx: Tx, userId: string, row: ConnectionRow) =>
  tx
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, row.organizationId),
        eq(s.agent.modelConnectionId, row.id),
        isNull(s.agent.archivedAt),
        agentReadable(userId),
      ),
    )
    .orderBy(asc(s.agent.name));

// Where the key goes. Behind one host two paths can be two servers.
const effective = ({
  provider,
  baseUrl,
}: Pick<ConnectionRow, "provider" | "baseUrl">) => {
  const url = baseUrl ?? providerFacts[provider].baseUrl;
  return url && new URL(url).href.replace(/\/+$/, "");
};

// A new key or address counts only when the provider accepts it; until then
// the old one stays.
export async function updateModelConnection(
  db: Database,
  userId: string,
  input: ModelConnectionSettings & {
    organizationId: string;
    connectionId: string;
    name?: string;
    key?: string;
    enabled?: boolean;
  },
): Promise<ModelConnectionView> {
  const { organizationId, connectionId } = input;
  const before = await readRow(db, organizationId, connectionId);
  requireStep(await viewer(db, userId, organizationId), before, "change");
  const definition = checked({
    name: input.name ?? before.name,
    ownerId: before.ownerId,
    provider: before.provider,
    codingTool: before.codingTool,
    wires: input.wires ?? before.wires,
    baseUrl: input.baseUrl === undefined ? before.baseUrl : input.baseUrl,
    models: input.models ?? before.models,
  });
  const key = cleanKey(before.provider, input.key);
  const moved = effective(before) !== effective(definition);
  // Otherwise whoever may edit the address could have the stored key sent to
  // their own server.
  if (moved && before.secret && !key)
    invalid(tr("The address changed. Enter the key again."));
  if (key) await assertCanStoreSecrets(db);
  const next: ConnectionRow = {
    ...before,
    ...definition,
    secret: key ? encryptSecret(before, key) : before.secret,
    enabled: input.enabled ?? before.enabled,
    updatedAt: new Date(),
  };
  const asks =
    !pastGateway(next.provider) &&
    (key !== undefined || moved || !next.models.length || !next.wires.length);
  if (asks) {
    const answer: Checked = await askProvider(endpointOf(next), next, true);
    if (answer.problem) throw refusedBy(next, answer.problem);
    Object.assign(next, {
      wires: answer.wires,
      models: answer.models,
      problem: null,
      checkedAt: new Date(),
    });
  }
  return factoryWrite(db, organizationId, async (tx) => {
    const who = await viewer(tx, userId, organizationId);
    const row = await readRow(tx, organizationId, connectionId, true);
    requireStep(who, row, "change");
    if (row.updatedAt.getTime() !== before.updatedAt.getTime())
      throw new DomainError(
        "conflict",
        tr(
          "Somebody else changed this connection just now. Look at it again first.",
        ),
      );
    if (
      row.workModel &&
      (!canServeWork(next) ||
        !next.models.some((m) => m.id === row.workModel) ||
        moved ||
        !next.wires.includes(row.wires[0]!))
    )
      invalid(tr("Choose another model for Litto and Work & Spaces first."));
    if (next.enabled)
      for (const agent of await agentsNaming(tx, userId, row)) {
        const broken = fitProblem(agent, next);
        if (broken && !fitProblem(agent, { ...row, enabled: true }))
          throw new DomainError(
            "conflict",
            tr("{agent} would stop working. {broken}", {
              agent: agent.name,
              broken,
            }),
          );
      }
    const { name, wires, baseUrl, models, secret, enabled } = next;
    await tx
      .update(s.modelConnection)
      .set({
        name,
        wires,
        baseUrl,
        models,
        secret,
        enabled,
        updatedAt: next.updatedAt,
        ...(asks && { problem: null, checkedAt: next.checkedAt }),
      })
      .where(eq(s.modelConnection.id, row.id));
    await audit(tx, userId, "model_connection.updated", next, {
      ...audited(next),
      enabled,
      keyChanged: key !== undefined,
    });
    // Whatever failed before was said about the old settings.
    if (asks)
      await closeBreaker(tx, {
        organizationId,
        kind: "model",
        key: row.id,
      });
    // Also tells the gateway, which ends the calls of one that is off.
    await wakeWaiting(tx, organizationId);
    return oneView(tx, who, row);
  }).catch(nameTaken);
}

// Forgets the key for good. Whatever still runs on it loses its model at
// once.
async function forget(tx: Tx, userId: string | null, row: ConnectionRow) {
  await tx
    .update(s.modelConnection)
    .set({
      removedAt: new Date(),
      updatedAt: new Date(),
      enabled: false,
      secret: null,
    })
    .where(eq(s.modelConnection.id, row.id));
  const released = await tx
    .update(s.agent)
    .set({ modelConnectionId: null })
    .where(
      and(
        eq(s.agent.organizationId, row.organizationId),
        eq(s.agent.modelConnectionId, row.id),
      ),
    )
    .returning();
  for (const agent of released) await projectAgent(tx, agent);
  await tx
    .delete(s.breaker)
    .where(
      and(
        eq(s.breaker.organizationId, row.organizationId),
        eq(s.breaker.kind, "model"),
        eq(s.breaker.key, row.id),
      ),
    );
  // A removed connection is unknown on the next heartbeat, which orders
  // sign-out even if the machine missed the removal.
  await tx
    .delete(s.machineSignIn)
    .where(
      and(
        eq(s.machineSignIn.organizationId, row.organizationId),
        eq(s.machineSignIn.connectionId, row.id),
      ),
    );
  await recordAuditEvent(tx, {
    organizationId: row.organizationId,
    actor: userId ? { id: userId } : null,
    action: "model_connection.removed",
    target: target(row),
    detail: {
      provider: row.provider,
      agents: released.map((a) => a.name),
    },
  });
  await wakeWaiting(tx, row.organizationId);
}
export function removeModelConnection(
  db: Database,
  userId: string,
  input: { organizationId: string; connectionId: string },
) {
  const { organizationId, connectionId } = input;
  return factoryWrite(db, organizationId, async (tx) => {
    const who = await viewer(tx, userId, organizationId);
    const row = await readRow(tx, organizationId, connectionId, true);
    requireStep(who, row, "remove");
    if (row.workModel)
      invalid(tr("Choose another model for Litto and Work & Spaces first."));
    // An administrator who ends a colleague's own one cannot change that
    // person's agents first.
    const theirs = row.ownerId !== null && row.ownerId !== userId;
    const used = theirs ? [] : await agentsNaming(tx, userId, row);
    if (used.length)
      throw new DomainError(
        "conflict",
        used.length === 1
          ? tr("{agent} uses this connection. Choose another for it first.", {
              agent: used[0]!.name,
            })
          : tr("{agents} use this connection. Choose another for them first.", {
              agents: used.map((a) => a.name).join(", "),
            }),
      );
    await forget(tx, userId, row);
    return { removed: true as const };
  });
}
export async function forgetPersonalConnections(
  tx: Tx,
  organizationId: string,
  userId: string,
) {
  const c = s.modelConnection;
  const rows = await tx
    .select()
    .from(c)
    .where(
      and(
        eq(c.organizationId, organizationId),
        eq(c.ownerId, userId),
        isNull(c.removedAt),
      ),
    )
    .for("update");
  for (const row of rows) await forget(tx, null, row);
}

// Nobody keeps the keys and plans of people who left.
export async function forgetFormerMembers(
  db: Database,
  options: { limit: number },
): Promise<number> {
  const rows = await db
    .select()
    .from(s.modelConnection)
    .where(
      and(
        isNull(s.modelConnection.removedAt),
        sql`${s.modelConnection.ownerId} is not null and not exists (
          select 1 from ${s.member} where ${s.member.organizationId} = ${s.modelConnection.organizationId}
            and ${s.member.userId} = ${s.modelConnection.ownerId})`,
      ),
    )
    .limit(options.limit);
  for (const { id, organizationId } of rows)
    await factoryWrite(db, organizationId, async (tx) => {
      const [row] = await tx
        .select()
        .from(s.modelConnection)
        .where(
          and(
            eq(s.modelConnection.id, id),
            eq(s.modelConnection.organizationId, organizationId),
            isNull(s.modelConnection.removedAt),
          ),
        )
        .for("update");
      if (row) await forget(tx, null, row);
    });
  return rows.length;
}

// Asks the provider now. One short answer may be billed.
export async function checkModelConnection(
  db: Database,
  userId: string,
  input: { organizationId: string; connectionId: string },
): Promise<ModelConnectionView> {
  const who = await viewer(db, userId, input.organizationId);
  const row = await readRow(db, input.organizationId, input.connectionId);
  requireStep(who, row, "check");
  await recheck(db, row, true);
  return oneView(db, who, row);
}

export function signOutModelConnection(
  db: Database,
  userId: string,
  input: { organizationId: string; connectionId: string; runnerId?: string },
): Promise<ModelConnectionView> {
  const { organizationId, connectionId, runnerId } = input;
  return factoryWrite(db, organizationId, async (tx) => {
    const who = await viewer(tx, userId, organizationId);
    const row = await readRow(tx, organizationId, connectionId, true);
    requireStep(who, row, "sign_out");
    const machines = await signOut(tx, organizationId, row.id, runnerId);
    if (machines)
      await audit(tx, userId, "model_connection.signed_out", row, { machines });
    return oneView(tx, who, row);
  });
}

export async function chooseWorkModel(
  db: Database,
  userId: string,
  input: { organizationId: string; connectionId: string; model: string },
) {
  const { organizationId, connectionId, model } = input;
  return db.transaction(async (tx) => {
    await lock(tx, organizationId);
    requireKind(await viewer(tx, userId, organizationId), null);
    const shared = connectionId === installationId(organizationId);
    const row = shared
      ? installation(organizationId, false)
      : await readRow(tx, organizationId, connectionId, true);
    if (
      !row ||
      (!shared && !canServeWork(row)) ||
      !row.models.some((m) => m.id === model)
    )
      throw new DomainError(
        "validation",
        tr("Choose the installation model or a shared connection."),
      );
    await tx
      .update(s.modelConnection)
      .set({ workModel: null })
      .where(
        and(
          eq(s.modelConnection.organizationId, organizationId),
          isNotNull(s.modelConnection.workModel),
        ),
      );
    if (!shared)
      await tx
        .update(s.modelConnection)
        .set({ workModel: model })
        .where(
          and(
            eq(s.modelConnection.organizationId, organizationId),
            eq(s.modelConnection.id, connectionId),
          ),
        );
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "model_connection.work",
      target: target(row),
      detail: { model },
    });
    await writeDirectoryProjection(tx, organizationId);
    return { connectionId, model };
  });
}

// ----------------------------------------------------------------- agents

// Which connection and model an agent uses. Null connection: the only one
// that fits. Null model: the first of its connection.
export function setAgentModel(
  db: Database,
  userId: string,
  input: {
    organizationId: string;
    agentId: string;
    connectionId: string | null;
    model: string | null;
  },
) {
  const { organizationId, agentId, connectionId, model } = input;
  return factoryWrite(db, organizationId, async (tx) => {
    await viewer(tx, userId, organizationId);
    const row = await lockAgentConnection(
      tx,
      organizationId,
      userId,
      connectionId,
    );
    const [agent] = await tx
      .select()
      .from(s.agent)
      .where(
        and(
          eq(s.agent.organizationId, organizationId),
          eq(s.agent.id, agentId),
          agentReadable(userId),
        ),
      )
      .for("update");
    if (!agent)
      throw new DomainError("not_found", tr("This agent no longer exists."));
    if (agent.ownerId !== userId)
      throw new DomainError(
        "forbidden",
        tr("Only the agent's owner can choose its model."),
      );
    if (agent.archivedAt)
      throw new DomainError(
        "conflict",
        tr("Restore this agent before changing it."),
      );
    const next: AgentRow = { ...agent, model, modelConnectionId: connectionId };
    if (row) {
      invalid(fitProblem(next, row));
    } else if (!toolOf(agent.harness) && model !== null)
      invalid(tr("{agent} takes no model connection.", { agent: agent.name }));
    const [saved] = await tx
      .update(s.agent)
      .set({ model, modelConnectionId: connectionId, updatedAt: new Date() })
      .where(eq(s.agent.id, agent.id))
      .returning();
    await projectAgent(tx, saved!);
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "agent.model_changed",
      target: { type: "agent", id: agent.id, label: agent.name },
      detail: { connectionId, model },
    });
    await wakeWaiting(tx, organizationId);
    return { agentId: agent.id, connectionId, model };
  });
}

// Refuses a colleague's instructions to a session that uses somebody's own
// key or plan: the one its agent names, or the one it has now.
export async function requireOwnCredential(
  tx: Tx,
  // Without `id`: one that is only about to start.
  session: {
    id?: string;
    organizationId: string;
    agentId: string;
    chosenModel: ModelChoice | null;
  },
  userId: string,
): Promise<void> {
  const [found] = await tx
    .select({ name: s.modelConnection.name })
    .from(s.modelConnection)
    .where(
      and(
        eq(s.modelConnection.organizationId, session.organizationId),
        isNull(s.modelConnection.removedAt),
        isNotNull(s.modelConnection.ownerId),
        ne(s.modelConnection.ownerId, userId),
        sql`(exists (select 1 from ${s.agent} where ${s.agent.id} = ${session.agentId}
              and ${s.modelConnection.id} = ${session.chosenModel ? (session.chosenModel.connectionId ?? null) : s.agent.modelConnectionId})
          or exists (select 1 from ${s.gatewayKey} where ${s.gatewayKey.sessionId} = ${session.id ?? null}
              and ${s.gatewayKey.connectionId} = ${s.modelConnection.id})
          or exists (select 1 from ${s.sessionAttempt} where ${s.sessionAttempt.sessionId} = ${session.id ?? null}
              and ${s.sessionAttempt.endedAt} is null
              and ${s.modelConnection.id} = any(${s.sessionAttempt.plans})))`,
      ),
    )
    .limit(1);
  if (found) throw new DomainError("conflict", oneOwner(found));
}
