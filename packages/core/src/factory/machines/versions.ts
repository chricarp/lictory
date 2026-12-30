import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { MachineAgent } from "@lictory/core/db/factory-schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { assertPerson, type AgentScope } from "@lictory/core/factory/authority";
import {
  harnessOf,
  logMachine,
  own,
  toolOf,
  type Attempt,
  type Machine,
} from "@lictory/core/factory/machines/base";
import {
  listVersions,
  readVersion,
  type Ask,
} from "@lictory/core/factory/machines/registry";
import { signalFactory } from "@lictory/core/factory/signals";
import { factoryWrite, projectRunner } from "@lictory/core/factory/store";
import {
  agentPackages,
  compareVersions,
  NPM_REGISTRY,
  type AgentOrder,
  type AgentRelease,
  type AgentStep,
} from "@lictory/machine-protocol/agent-versions";
import {
  codingTools,
  type CodingTool,
} from "@lictory/machine-protocol/profiles";
import {
  ONLINE_SECONDS,
  type MachineReport,
} from "@lictory/machine-protocol/protocol";
import { sessionHarness } from "@lictory/core/factory/chosen-model";
import { tr } from "@lictory/core/i18n/text";

// Which version of each coding agent a machine's next session gets. Lictory
// decides, and machines hold what it names. A version no machine of the
// organization has run a session with goes to one of them first, whoever
// asked for it. The others follow once a session there ended well.

export type VersionsRow = typeof s.codingAgentVersion.$inferSelect;
type Agents = Machine["agents"];
type Self = Pick<
  Machine,
  "id" | "organizationId" | "name" | "report" | "agents"
>;
export const tools = Object.keys(agentPackages) as CodingTool[];

const HOUR_MS = 3_600_000;
// How long a vendor's newest is out before `automatic` takes it, where the
// vendor calls none stable.
const RIPE_MS = 48 * HOUR_MS;
const CHECK_MS = 6 * HOUR_MS;
const RETRY_MS = 10 * 60_000;
// Versions of the registry that are kept, and those that ran on a machine.
const KEPT = 30;
const RAN = 5;
const remember = (version: string, ran: string[]) =>
  [version, ...ran.filter((v) => v !== version)].slice(0, RAN);
const newer = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && (!b || compareVersions(a, b) > 0);

// What an organization starts with, before Lictory looked at the registry.
const blank = (organizationId: string, tool: CodingTool): VersionsRow => ({
  organizationId,
  tool,
  mode: "automatic",
  version: null,
  taken: null,
  stable: null,
  newest: null,
  releases: [],
  stopped: {},
  checkedAt: null,
  nextCheckAt: new Date(0),
  problem: null,
});
const versionOf = (organizationId: string, tool: CodingTool) =>
  and(
    eq(s.codingAgentVersion.organizationId, organizationId),
    eq(s.codingAgentVersion.tool, tool),
  );
export async function versionsOf(
  tx: Tx | Database,
  organizationId: string,
): Promise<VersionsRow[]> {
  const rows = await tx
    .select()
    .from(s.codingAgentVersion)
    .where(eq(s.codingAgentVersion.organizationId, organizationId));
  return tools.map(
    (tool) => rows.find((r) => r.tool === tool) ?? blank(organizationId, tool),
  );
}

// What `automatic` takes.
const due = (
  { stable, releases }: Pick<VersionsRow, "stable" | "releases">,
  now: number,
) =>
  stable
    ? releases.find((r) => !newer(r.version, stable))
    : (releases.find((r) => Date.parse(r.publishedAt) <= now - RIPE_MS) ??
      releases.at(-1));

// What every machine is to have in the end. Null: nothing is known, or
// nothing is left.
export function wanted(
  row: Pick<
    VersionsRow,
    "mode" | "version" | "taken" | "stable" | "releases" | "stopped"
  >,
  now = Date.now(),
): string | null {
  const { mode, version, taken, stable, stopped } = row;
  if (mode === "off") return null;
  if (mode !== "automatic")
    return version && !stopped[version] ? version : null;
  const releases = row.releases.filter((r) => !stopped[r.version]);
  const ripe = due({ stable, releases }, now)?.version ?? null;
  return taken && newer(taken, ripe) && !stopped[taken] ? taken : ripe;
}
const complete = (row: VersionsRow, version: string | null) =>
  row.releases.find(
    (r): r is AgentRelease => r.version === version && !!r.parts,
  );

// Another machine of the organization. `stuck`: it cannot download, so it
// does not hold up the rest.
export type Other = {
  agent: MachineAgent | undefined;
  online: boolean;
  stuck: boolean;
};
// A session ended well with this version there, or none failed because of it
// for an hour.
const settled = (a: MachineAgent | undefined, version: string, now: number) =>
  !!a &&
  (a.ran.includes(version) ||
    (a.use === version && now - Date.parse(a.since) > HOUR_MS));
// It is there, or on its way, and the others wait for what comes of it.
const goesFirst = ({ agent: a, online, stuck }: Other, version: string) =>
  online && !stuck && (a?.next === version || a?.use === version);

// Moves one coding agent of one machine by one step. Without `others` it
// says when it needs them: `turn`. A version that failed comes back as
// `stop`.
export function step(
  row: VersionsRow,
  machine: MachineReport,
  before: MachineAgent | undefined,
  others: Other[] | null,
  now = Date.now(),
): {
  agent?: MachineAgent;
  stop?: { version: string; reason: string };
  turn?: true;
} {
  const copies = machine.agents?.filter((c) => c.id === row.tool);
  const fromImage = machine.harnesses.some(
    (h) => h.id === row.tool && !h.installed,
  );
  if (row.mode === "off" || fromImage) return {};
  // It says nothing of its agents while its Docker is away, and still has
  // them.
  if (!copies) return before ? { agent: before } : {};
  const since = new Date(now).toISOString();
  const agent = before ?? {
    use: null,
    since,
    ran: [],
    previous: null,
    next: null,
  };
  const { use, previous, next, ran } = agent;
  const back = row.mode === "held";
  const proven = use !== null && ran.includes(use);

  const bad = copies.find(
    (c) =>
      c.state === "failed" &&
      !c.unreached &&
      !row.stopped[c.version] &&
      (c.version === next || (c.version === use && !proven)),
  );
  if (bad)
    return {
      agent,
      stop: {
        version: bad.version,
        reason: bad.error ?? tr("Not installed."),
      },
    };
  if (use && row.stopped[use] && !proven && previous)
    return {
      agent: { ...agent, use: previous, since, previous: null, next: null },
    };

  const target = wanted(row, now);
  const stay = { agent: next ? { ...agent, next: null } : agent };
  if (!target || target === use) return stay;
  // It works here. Trouble elsewhere is no reason to take it away.
  if (row.mode === "automatic" && use && row.stopped[use] && newer(use, target))
    return stay;

  const ready = (v: string | null) =>
    !!complete(row, v) &&
    copies.some((c) => c.version === v && c.state === "ready");
  // Who goes back to it says that it works.
  if (back && ready(target))
    return {
      agent: {
        use: target,
        since,
        ran: remember(target, ran),
        previous: use,
        next: null,
      },
    };
  if (next && (next === target || !use) && ready(next))
    return {
      agent: {
        ...agent,
        use: next,
        since,
        // One that worked, if there is one.
        previous:
          use &&
          !row.stopped[use] &&
          (ran.includes(use) || !previous || !ran.includes(previous))
            ? use
            : previous,
        next: null,
      },
    };
  if (next === target || !complete(row, target)) return { agent };
  const go = { agent: { ...agent, next: target } };
  if (back || ran.includes(target)) return go;
  if (!others) return { agent, turn: true };
  if (others.some((o) => settled(o.agent, target, now))) return go;
  if (!others.some((o) => goesFirst(o, target))) return go;
  if (use) return stay;
  // A new machine starts with what the others use.
  const usual = others.find(
    ({ agent: a }) =>
      a?.use && a.use !== target && !row.stopped[a.use] && complete(row, a.use),
  )?.agent?.use;
  return { agent: { ...agent, next: usual ?? target } };
}

// What the next session on a machine can use: what its image brings, and the
// chosen version of the others.
const usable = (rows: VersionsRow[], report: MachineReport, agents: Agents) => [
  ...report.harnesses.filter(
    (h) => !h.installed && rows.find((r) => r.tool === h.id)?.mode !== "off",
  ),
  ...tools.flatMap((id) => {
    const version = agents[id]?.use;
    const ready = report.agents?.some(
      (c) => c.id === id && c.version === version && c.state === "ready",
    );
    return version && ready ? [{ id, version, installed: true as const }] : [];
  }),
];

const isStuck = (
  copies: MachineReport["agents"] | null,
  tool: CodingTool,
  a?: MachineAgent,
) =>
  !!copies?.some((c) => c.id === tool && c.version === a?.next && c.unreached);
// The organization's other machines. Until the transaction ends no second one
// reads them to go first.
async function othersOf(tx: Tx, self: Self) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`coding-agents:${self.organizationId}`}, 0))`,
  );
  const rows = await tx
    .select({
      agents: s.runner.agents,
      copies: sql<MachineReport["agents"] | null>`${s.runner.report}->'agents'`,
      online: sql<boolean>`coalesce(${s.runner.lastSeenAt} > now() - make_interval(secs => ${ONLINE_SECONDS}), false)`,
    })
    .from(s.runner)
    .where(
      and(
        eq(s.runner.organizationId, self.organizationId),
        eq(s.runner.protocol, 2),
        ne(s.runner.id, self.id),
        isNull(s.runner.revokedAt),
        ne(s.runner.state, "quarantined"),
      ),
    );
  return (tool: CodingTool): Other[] =>
    rows.map(({ agents, copies, online }) => ({
      agent: agents[tool],
      online,
      stuck: isStuck(copies, tool, agents[tool]),
    }));
}

// A session ended well here with what it runs now.
async function prove(tx: Tx, self: Self, agents: Agents) {
  const open = tools.filter((id) => {
    const a = agents[id];
    return a?.use && !a.ran.includes(a.use);
  });
  if (!open.length) return;
  const facts = open.map((tool) => ({
    tool,
    harness: harnessOf(tool),
    version: agents[tool]!.use,
    since: agents[tool]!.since,
  }));
  const [found] = await tx
    .select({
      tools: sql<
        CodingTool[]
      >`coalesce(to_jsonb(array_agg(distinct t.tool)), '[]')`,
    })
    .from(s.sessionAttempt)
    .innerJoin(
      s.agentSession,
      own(s.agentSession, self.organizationId, s.sessionAttempt.sessionId),
    )
    .innerJoin(
      s.agent,
      own(s.agent, self.organizationId, s.agentSession.agentId),
    )
    .innerJoin(
      sql`jsonb_to_recordset(${JSON.stringify(facts)}::jsonb) as t(tool text, harness text, version text, since timestamptz)`,
      sql`${sessionHarness} = t.harness and ${s.sessionAttempt.agents}->>t.tool = t.version and ${s.sessionAttempt.endedAt} >= t.since`,
    )
    .where(
      and(
        eq(s.sessionAttempt.organizationId, self.organizationId),
        eq(s.sessionAttempt.runnerId, self.id),
        eq(s.sessionAttempt.state, "completed"),
      ),
    );
  for (const tool of found!.tools) {
    const its = agents[tool]!;
    agents[tool] = { ...its, ran: remember(its.use!, its.ran) };
  }
}

async function stop(
  tx: Tx,
  organizationId: string,
  tool: CodingTool,
  version: string,
  how: {
    runnerId: string;
    machine: string;
    reason: string;
    sessionId?: string;
  },
) {
  const entry = {
    ...how,
    reason: how.reason.slice(0, 1000),
    at: new Date().toISOString(),
  };
  // An older version may be needed now, and Lictory has to look up what
  // belongs to it.
  await tx
    .update(s.codingAgentVersion)
    .set({
      stopped: sql`${s.codingAgentVersion.stopped} || ${JSON.stringify({ [version]: entry })}::jsonb`,
      nextCheckAt: sql`now()`,
    })
    .where(versionOf(organizationId, tool));
  await recordAuditEvent(tx, {
    organizationId,
    actor: null,
    action: "coding_agent.stopped",
    target: {
      type: "coding_agent",
      id: tool,
      label: `${codingTools[tool].label} ${version}`,
    },
    detail: { version, machine: how.machine, reason: entry.reason },
  });
  return entry;
}

// What a machine has now, by what its organization wants. The caller holds
// its row and saves it.
export async function settle(
  tx: Tx,
  self: Self,
  rows?: VersionsRow[],
): Promise<Pick<Machine, "report" | "agents" | "harnesses">> {
  rows ??= await versionsOf(tx, self.organizationId);
  const agents = { ...self.agents };
  await prove(tx, self, agents);
  let others: Awaited<ReturnType<typeof othersOf>> | undefined;
  for (const row of rows) {
    // At most: it failed, back to the last one, on to another, which is
    // there already.
    for (let i = 0; i < 6; i++) {
      const before = agents[row.tool];
      const next = step(row, self.report, before, others?.(row.tool) ?? null);
      // Always before a version is written down as stopped, or two machines
      // could wait for each other.
      if (next.turn || next.stop) others ??= await othersOf(tx, self);
      if (next.turn) continue;
      if (next.stop) {
        const { version, reason } = next.stop;
        const entry = await stop(tx, self.organizationId, row.tool, version, {
          runnerId: self.id,
          machine: self.name,
          reason,
        });
        row.stopped = { ...row.stopped, [version]: entry };
        continue;
      }
      if (next.agent) agents[row.tool] = next.agent;
      else delete agents[row.tool];
      if (isDeepStrictEqual(before, next.agent)) break;
    }
  }
  const harnesses = usable(rows, self.report, agents);
  return {
    report: { ...self.report, harnesses },
    agents,
    harnesses: harnesses.map(({ id, version }) => ({
      id: harnessOf(id),
      version,
    })),
  };
}
// The same for a machine that did not ask.
export async function settleNow(
  tx: Tx,
  row: Machine,
  versions?: VersionsRow[],
): Promise<Machine> {
  const next = { ...row, ...(await settle(tx, row, versions)) };
  if (
    !isDeepStrictEqual([row.report, row.agents], [next.report, next.agents])
  ) {
    await tx
      .update(s.runner)
      .set({
        report: next.report,
        agents: next.agents,
        harnesses: next.harnesses,
      })
      .where(own(s.runner, row.organizationId, row.id));
    await projectRunner(tx, next);
  }
  return next;
}

// What a machine is to hold. Undefined: it cannot install any.
export async function orderFor(
  tx: Tx,
  self: Pick<Self, "organizationId" | "report" | "agents">,
): Promise<AgentOrder | undefined> {
  if (!self.report.agents) return undefined;
  const rows = await versionsOf(tx, self.organizationId);
  const chosen = await tx
    .selectDistinct({ harness: s.agent.harness })
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, self.organizationId),
        isNull(s.agent.archivedAt),
      ),
    );
  const used = new Set(chosen.map((c) => toolOf(c.harness)));
  const versions = rows
    .toSorted((a, b) => Number(used.has(b.tool)) - Number(used.has(a.tool)))
    .flatMap((row) => {
      const { use, next, previous } = self.agents[row.tool] ?? {};
      return [use ?? next, next, previous].flatMap((version, urgency) => {
        const release = complete(row, version ?? null);
        return release ? [{ id: row.tool, ...release, urgency }] : [];
      });
    })
    .toSorted((a, b) => a.urgency - b.urgency)
    .map(({ urgency: _, ...release }) => release);
  return {
    registry: NPM_REGISTRY,
    versions: versions.filter(
      (v, i) =>
        versions.findIndex((o) => o.id === v.id && o.version === v.version) ===
        i,
    ),
  };
}

// The version a session gets of its coding agent. None: the machine's image
// brings it.
export function assignedVersions(
  { agents, report }: Pick<Machine, "agents" | "report">,
  tool: CodingTool,
) {
  const { use, ran = [], previous } = agents[tool] ?? {};
  return !use || report.harnesses.some((h) => h.id === tool && !h.installed)
    ? []
    : [
        {
          id: tool,
          version: use,
          ...(!ran.includes(use) && previous && { unproven: true }),
        },
      ];
}

// An agent did nothing at all. When its version is new on that machine, the
// version is to blame: it stops, and the text says how the session goes on.
// Null: something else is the matter.
export async function blameVersion(
  tx: Tx,
  held: Pick<Attempt, "organizationId" | "runnerId" | "agents" | "sessionId">,
  harness: string | null,
): Promise<string | null> {
  const { organizationId, sessionId } = held;
  const tool = toolOf(harness);
  const version = tool && held.agents[tool];
  if (!version) return null;
  const [at] = await tx
    .select({ name: s.runner.name, agents: s.runner.agents })
    .from(s.runner)
    .where(own(s.runner, organizationId, held.runnerId));
  const here = at?.agents[tool];
  if (
    at &&
    here?.use === version &&
    !here.ran.includes(version) &&
    here.previous
  ) {
    await stop(tx, organizationId, tool, version, {
      runnerId: held.runnerId,
      machine: at.name,
      reason: tr("The agent did not begin its first session."),
      sessionId,
    });
    return tr(
      "{tool} {version} does not begin on {machine}. The session goes on with {previous}.",
      {
        tool: codingTools[tool].label,
        version,
        machine: at.name,
        previous: here.previous,
      },
    );
  }
  // It does not begin with the earlier version either, so the session is the
  // reason.
  await tx
    .update(s.codingAgentVersion)
    .set({
      stopped: sql`coalesce((select jsonb_object_agg(key, value) from jsonb_each(${s.codingAgentVersion.stopped})
        where value->>'sessionId' is distinct from ${sessionId}), '{}')`,
    })
    .where(
      and(
        versionOf(organizationId, tool),
        sql`${s.codingAgentVersion.stopped} @? ${`$.* ? (@.sessionId == ${JSON.stringify(sessionId)})`}::jsonpath`,
      ),
    );
  return null;
}

// ----------------------------------------------------------- the registry

const isRegistry = (error: unknown): error is DomainError =>
  error instanceof DomainError && error.kind === "registry";

// Asks the registry for one coding agent and keeps what machines may need.
// `also`: a version somebody named.
export async function checkVersions(
  db: Database,
  organizationId: string,
  tool: CodingTool,
  also?: string,
  ask?: Ask,
): Promise<void> {
  const known = (await versionsOf(db, organizationId)).find(
    (r) => r.tool === tool,
  )!;
  const machines = await db
    .select({ agents: s.runner.agents })
    .from(s.runner)
    .where(
      and(
        eq(s.runner.organizationId, organizationId),
        eq(s.runner.protocol, 2),
        isNull(s.runner.revokedAt),
      ),
    );
  const needed = new Set(
    [
      also,
      known.version,
      known.taken,
      ...machines.flatMap(({ agents }) => {
        const a = agents[tool];
        return [a?.use, a?.next, a?.previous];
      }),
    ].filter((v) => typeof v === "string"),
  );
  const { name } = agentPackages[tool];
  let problem: string | null = null;
  let found: Pick<VersionsRow, "releases" | "newest" | "stable"> | undefined;
  try {
    const { releases: all, newest, stable } = await listVersions(tool, ask);
    if (also && !all.some((r) => r.version === also))
      throw new DomainError(
        "not_found",
        tr("The registry has no {name}@{version}.", { name, version: also }),
      );
    if (!all.length)
      throw new DomainError(
        "unavailable",
        tr(
          "The registry lists no version of {name} with its date and checksum.",
          { name },
        ),
        undefined,
        "registry",
      );
    const releases = all
      .filter(
        (r, i) => i < KEPT || r.version === stable || needed.has(r.version),
      )
      .map((r) => {
        const { parts } =
          known.releases.find((k) => k.integrity === r.integrity) ?? {};
        return parts ? { ...r, parts } : r;
      });
    // The vendor took it back, and a machine still has it.
    for (const old of known.releases)
      if (
        needed.has(old.version) &&
        !releases.some((r) => r.version === old.version)
      )
        releases.push(old);
    const target = wanted({ ...known, stable, releases });
    await Promise.all(
      releases.map(async (release) => {
        const { version, integrity } = release;
        if (
          release.parts ||
          !(needed.has(version) || version === target || newer(version, target))
        )
          return;
        try {
          const read = await readVersion(tool, version, ask);
          if (read.integrity !== integrity)
            throw new DomainError(
              "unavailable",
              tr("The registry says two things about {name}@{version}.", {
                name,
                version,
              }),
              undefined,
              "registry",
            );
          release.parts = read.parts;
        } catch (error) {
          if (!isRegistry(error) || version === also) throw error;
          if (version === target) problem = error.message;
        }
      }),
    );
    found = { releases, newest, stable };
  } catch (error) {
    if (!isRegistry(error) || also) throw error;
    problem = error.message;
  }
  const values = {
    ...found,
    ...(found && { checkedAt: new Date() }),
    nextCheckAt: new Date(Date.now() + (problem ? RETRY_MS : CHECK_MS)),
    problem,
  };
  await factoryWrite(db, organizationId, (tx) =>
    tx
      .insert(s.codingAgentVersion)
      .values({ organizationId, tool, ...values })
      .onConflictDoUpdate({
        target: [
          s.codingAgentVersion.organizationId,
          s.codingAgentVersion.tool,
        ],
        set: values,
      }),
  );
}

// The coding agents of each organization with a machine, a few times a day.
export async function lookForVersions(
  db: Database,
  ask?: Ask,
): Promise<number> {
  const found = await db.execute<{ organizationId: string; tool: CodingTool }>(
    sql`
    with missing as (
      insert into coding_agent_version (organization_id, tool, next_check_at)
      select o.id, t.tool, now() + interval '10 minutes' from organization o
        cross join jsonb_array_elements_text(${JSON.stringify(tools)}::jsonb) as t(tool)
        where exists (select 1 from runner r where r.organization_id = o.id and r.protocol = 2 and r.revoked_at is null)
          and not exists (select 1 from coding_agent_version v where v.organization_id = o.id and v.tool = t.tool)
      on conflict do nothing returning organization_id, tool
    ), due as (
      update coding_agent_version set next_check_at = now() + interval '10 minutes'
      where (organization_id, tool) in (
        select v.organization_id, v.tool from coding_agent_version v
        where v.next_check_at <= now() and v.mode <> 'off'
          and exists (select 1 from runner r where r.organization_id = v.organization_id and r.protocol = 2 and r.revoked_at is null)
        order by v.next_check_at limit 50 for update skip locked)
      returning organization_id, tool
    )
    select organization_id as "organizationId", tool from missing union all select * from due`,
  );
  // All of one organization together: a new machine first installs what
  // sessions use, once Lictory knows it.
  for (const [organizationId, its] of Map.groupBy(
    [...found],
    (d) => d.organizationId,
  ))
    await Promise.all(
      its.map(({ tool }) =>
        checkVersions(db, organizationId, tool, undefined, ask).catch(
          (error: unknown) =>
            logMachine(
              "agent_versions_failed",
              {
                organizationId,
                tool,
                error: error instanceof Error ? error.name : "unknown",
              },
              "error",
            ),
        ),
      ),
    );
  return found.length;
}

// --------------------------------------------------------- what people do

// The version most machines had before. Null: they went back already, or
// never had another.
function backFrom(machines: Pick<Machine, "agents">[], tool: CodingTool) {
  const times = new Map<string, number>();
  for (const { agents } of machines) {
    const { use, previous } = agents[tool] ?? {};
    if (previous && newer(use, previous))
      times.set(previous, (times.get(previous) ?? 0) + 1);
  }
  return [...times].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

type Policy = Pick<VersionsRow, "mode" | "version" | "taken" | "stopped">;
function stepped(
  row: VersionsRow,
  input: AgentStep,
  back: string | null,
): Policy {
  // Whoever takes a version wants it tried again.
  const again = (version: string) => {
    const stopped = { ...row.stopped };
    delete stopped[version];
    return stopped;
  };
  const { stopped } = row;
  switch (input.step) {
    case "update": {
      const version = row.newest;
      if (!version || !complete(row, version))
        throw new DomainError(
          "conflict",
          row.problem ??
            tr("Lictory knows no version yet. Try again in a few minutes."),
        );
      return row.mode === "fixed"
        ? { mode: "fixed", version, taken: null, stopped: again(version) }
        : {
            mode: "automatic",
            version: null,
            taken: version,
            stopped: again(version),
          };
    }
    case "back":
      if (!back)
        throw new DomainError(
          "conflict",
          tr("No machine has an earlier version."),
        );
      return { mode: "held", version: back, taken: null, stopped };
    case "fix":
      return {
        mode: "fixed",
        version: input.version,
        taken: null,
        stopped: again(input.version),
      };
    case "automatic":
      // One that was fixed above what is due stays until the vendor gets
      // there.
      return {
        mode: "automatic",
        version: null,
        taken: row.mode === "fixed" ? row.version : null,
        stopped,
      };
    case "off":
      return { mode: "off", version: null, taken: null, stopped };
  }
}

const machinesOf = (organizationId: string) =>
  and(
    eq(s.runner.organizationId, organizationId),
    eq(s.runner.protocol, 2),
    isNull(s.runner.revokedAt),
  );

async function requireAdministrator(
  tx: Tx | Database,
  userId: string,
  organizationId: string,
) {
  if (!isAdmin(await authorize(tx, userId, organizationId)))
    throw new DomainError(
      "forbidden",
      tr(
        "Only an organization administrator can change coding agents on machines.",
      ),
    );
}

export async function changeCodingAgent(
  db: Database,
  actor: { userId: string; agent?: AgentScope | null },
  organizationId: string,
  tool: CodingTool,
  input: AgentStep,
  ask?: Ask,
) {
  assertPerson(actor.agent, "changing coding agents");
  await requireAdministrator(db, actor.userId, organizationId);
  const known = (await versionsOf(db, organizationId)).find(
    (r) => r.tool === tool,
  )!;
  const named = input.step === "fix" ? input.version : null;
  if (
    named
      ? !complete(known, named)
      : input.step === "update" && !complete(known, known.newest)
  )
    await checkVersions(db, organizationId, tool, named ?? undefined, ask);
  await factoryWrite(db, organizationId, async (tx) => {
    await requireAdministrator(tx, actor.userId, organizationId);
    // Machines before versions, as in a heartbeat.
    const machines = (await tx
      .select()
      .from(s.runner)
      .where(machinesOf(organizationId))
      .orderBy(asc(s.runner.id))
      .for("update")) as Machine[];
    await tx
      .insert(s.codingAgentVersion)
      .values({ organizationId, tool })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(s.codingAgentVersion)
      .where(versionOf(organizationId, tool))
      .for("update");
    const next = stepped(row!, input, backFrom(machines, tool));
    await tx
      .update(s.codingAgentVersion)
      .set({ ...next, ...(row!.mode === "off" && { nextCheckAt: new Date() }) })
      .where(versionOf(organizationId, tool));
    const versions = await versionsOf(tx, organizationId);
    for (const machine of machines)
      await settleNow(tx, machine, structuredClone(versions));
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: actor.userId },
      action: "coding_agent.changed",
      target: {
        type: "coding_agent",
        id: tool,
        label: codingTools[tool].label,
      },
      detail: {
        step: input.step,
        version: next.version ?? next.taken,
        from: wanted(row!),
      },
    });
    await signalFactory(tx, { organizationId });
  });
  return listCodingAgents(db, actor.userId, organizationId);
}

// The version the organization wants and does not get.
function refused(row: VersionsRow) {
  const target = wanted(row);
  const version =
    row.mode === "automatic"
      ? Object.keys(row.stopped)
          .filter((v) => newer(v, target))
          .toSorted((a, b) => compareVersions(b, a))[0]
      : row.mode === "fixed" && row.version && row.stopped[row.version]
        ? row.version
        : undefined;
  if (!version) return null;
  const { machine, reason, at } = row.stopped[version]!;
  return { version, machine, reason, at };
}

// Every coding agent, the version machines are to have, and what each
// machine has.
export async function listCodingAgents(
  db: Database,
  userId: string,
  organizationId: string,
) {
  await authorize(db, userId, organizationId);
  const [rows, machines] = await Promise.all([
    versionsOf(db, organizationId),
    db
      .select({
        id: s.runner.id,
        name: s.runner.name,
        agents: s.runner.agents,
        harnesses: s.runner.harnesses,
      })
      .from(s.runner)
      .where(machinesOf(organizationId))
      .orderBy(asc(s.runner.name)),
  ]);
  const now = Date.now();
  return rows.map((row) => {
    const version = wanted(row, now);
    const newest = row.releases.find((r) => r.version === row.newest);
    const ripe = newest && Date.parse(newest.publishedAt) + RIPE_MS;
    return {
      id: row.tool,
      label: codingTools[row.tool].label,
      mode: row.mode,
      version:
        row.mode === "held" || row.mode === "fixed" ? row.version : version,
      newest: row.newest,
      publishedAt: newest?.publishedAt ?? null,
      // When `automatic` takes the newest.
      due:
        row.mode === "automatic" &&
        !row.stable &&
        newer(row.newest, version) &&
        ripe &&
        ripe > now
          ? new Date(ripe).toISOString()
          : null,
      back: row.mode === "off" ? null : backFrom(machines, row.tool),
      stopped: refused(row),
      checkedAt: row.checkedAt?.toISOString() ?? null,
      problem: row.mode === "off" ? null : row.problem,
      choices: row.releases.slice(0, KEPT).map((r) => r.version),
      machines: machines.map((m) => ({
        id: m.id,
        name: m.name,
        version:
          m.harnesses.find((h) => h.id === harnessOf(row.tool))?.version ??
          null,
        next: m.agents[row.tool]?.next ?? null,
      })),
    };
  });
}
