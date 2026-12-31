import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Database } from "@lictory/core/domain/service";
import { factoryWrite } from "@lictory/core/factory/store";
import { closeBreaker } from "@lictory/core/gateway/breaker";
import { wakeWaiting } from "@lictory/core/gateway/waiting";
import { logError } from "@lictory/core/gateway/calls";
import type { ConnectionRow } from "@lictory/core/gateway/choice";
import {
  askOnce,
  checkOpenRouterKey,
  endpointOf,
  listModels,
  NOT_COMPATIBLE,
  spokenWires,
  type Endpoint,
} from "@lictory/core/gateway/providers";
import { UpstreamError } from "@lictory/core/gateway/upstream";
import { rank } from "@lictory/machine-protocol/prices";
import {
  pastGateway,
  type ModelEntry,
  type ModelWire,
} from "@lictory/machine-protocol/profiles";
import { tr } from "@lictory/core/i18n/text";

// A connection works when the other side said so. What it said last is kept
// on the row, for settings and for whoever wonders why nothing starts.

const ASK_MS = 45_000;

const isLocal = (host: string) =>
  /^(?:localhost|127\.[\d.]+|\[::1\])$/.test(host);

// What a refusal says, or the error itself when it is ours.
function said(error: unknown, { baseUrl }: Endpoint): string {
  if (error instanceof UpstreamError) {
    if (error.sent || error.refused) return error.message;
    const here = baseUrl && isLocal(new URL(baseUrl).hostname);
    const problem = error.message;
    return here
      ? tr(
          "Lictory could not reach it. {problem} Here localhost is the computer or container Lictory runs in. Enter the address the model server has from there.",
          { problem },
        )
      : tr(
          "Lictory could not reach it. {problem} Check the address and that the server is running.",
          { problem },
        );
  }
  if (error instanceof Error && error.name === "TimeoutError")
    return tr(
      "It did not answer within {seconds} seconds. A server that still loads its model needs longer.",
      { seconds: ASK_MS / 1000 },
    );
  throw error;
}

// What to offer of a long list: the vendors' models we know, best first, or
// else all of a server's own.
function choose(offered: ModelEntry[], own: boolean): ModelEntry[] {
  const known = offered
    .flatMap((entry) => {
      const at = rank(entry.id);
      return at === null ? [] : [{ entry, at }];
    })
    .toSorted((a, b) => a.at - b.at)
    .map((m) => m.entry);
  return own || !known.length ? offered.slice(0, 50) : known.slice(0, 20);
}

export type Checked = {
  models: ModelEntry[];
  wires: ModelWire[];
  // In plain words, or null: it works.
  problem: string | null;
};
// Asks a provider for its models and, `thorough`, for one word, which it may
// bill. Empty models and protocols are filled with what it answers.
export async function askProvider(
  endpoint: Endpoint,
  given: { models: ModelEntry[]; wires: ModelWire[] },
  thorough: boolean,
): Promise<Checked> {
  const found = { models: given.models, wires: given.wires };
  const signal = () => AbortSignal.timeout(ASK_MS);
  try {
    if (endpoint.provider === "openrouter")
      await checkOpenRouterKey(endpoint, signal());
    const offered = await listModels(endpoint, signal());
    if (!found.wires.length)
      found.wires = await spokenWires(endpoint, signal());
    const [wire] = found.wires;
    if (!wire)
      return {
        ...found,
        problem: tr(NOT_COMPATIBLE),
      };
    if (!found.models.length)
      found.models = choose(offered ?? [], endpoint.provider === "self-hosted");
    const [first] = found.models;
    if (!first)
      return {
        ...found,
        problem: tr("It lists no models. Add the ones to use."),
      };
    // A list can be free to read for a key whose credit is spent.
    if (thorough) await askOnce(endpoint, wire, first.id, signal());
    return { ...found, problem: null };
  } catch (error) {
    return { ...found, problem: said(error, endpoint) };
  }
}

const theRow = (row: Pick<ConnectionRow, "id" | "organizationId">) =>
  and(
    eq(s.modelConnection.id, row.id),
    eq(s.modelConnection.organizationId, row.organizationId),
    isNull(s.modelConnection.removedAt),
  );

// Asks about a saved connection and keeps the answer.
export async function recheck(
  db: Database,
  row: ConnectionRow,
  thorough: boolean,
): Promise<void> {
  if (pastGateway(row.provider)) return;
  const next = await askProvider(endpointOf(row), row, thorough);
  await factoryWrite(db, row.organizationId, async (tx) => {
    const [before] = await tx
      .select()
      .from(s.modelConnection)
      .where(theRow(row))
      .for("update");
    // The answer is about what was asked. Whoever changed that meanwhile
    // asked again.
    if (before?.secret !== row.secret || before.baseUrl !== row.baseUrl) return;
    await tx
      .update(s.modelConnection)
      .set({
        problem: next.problem,
        checkedAt: new Date(),
        wires: before.wires.length ? before.wires : next.wires,
        models: before.models.length ? before.models : next.models,
      })
      .where(theRow(row));
    if (next.problem || !thorough) return;
    // Only an answer shows that it answers again. Then nobody waits out the
    // pause any longer.
    await closeBreaker(tx, {
      organizationId: row.organizationId,
      kind: "model",
      key: row.id,
    });
    if (before.problem) await wakeWaiting(tx, row.organizationId, row.id);
  });
}

// Work was refused for its key: everyone sees it now, and Lictory asks until
// it works again.
export async function credentialRefused(
  db: Database,
  row: ConnectionRow,
): Promise<void> {
  if (!row.secret || row.problem) return;
  await db
    .update(s.modelConnection)
    .set({
      problem: tr("The key was refused. Enter another one."),
      checkedAt: new Date(),
    })
    .where(
      and(
        theRow(row),
        eq(s.modelConnection.secret, row.secret),
        isNull(s.modelConnection.problem),
      ),
    );
}

// Sessions failed on it, its pause is over, and none is trying it. There may
// be none left that needs it.
const untried = sql<boolean>`exists (select 1 from ${s.breaker}
  where ${s.breaker.organizationId} = ${s.modelConnection.organizationId}
    and ${s.breaker.kind} = 'model' and ${s.breaker.key} = ${s.modelConnection.id}
    and ${s.breaker.until} < now() and coalesce(${s.breaker.probeUntil} < now(), true))`;

// Asks a few connections whose answer has grown old: every six hours, and
// soon again while something is wrong. Taking a row moves its time, so
// workers never share one.
export async function refreshDueConnections(
  db: Database,
  options: { limit: number },
): Promise<{ claimed: number; failed: number }> {
  const due = db
    .select({ id: s.modelConnection.id })
    .from(s.modelConnection)
    .where(
      and(
        eq(s.modelConnection.enabled, true),
        isNull(s.modelConnection.removedAt),
        isNotNull(s.modelConnection.checkedAt),
        sql`${s.modelConnection.checkedAt} < now() - case when ${s.modelConnection.problem} is null and not ${untried}
          then interval '6 hours' else interval '5 minutes' end`,
      ),
    )
    .orderBy(s.modelConnection.checkedAt)
    .limit(options.limit)
    .for("update", { skipLocked: true });
  const rows = await db
    .update(s.modelConnection)
    .set({ checkedAt: sql`now()` })
    .where(inArray(s.modelConnection.id, due))
    .returning({ row: s.modelConnection, untried });
  let failed = 0;
  await Promise.all(
    rows.map(({ row, untried }) =>
      // A list may be free where answers are not, so what once failed has to
      // answer again.
      recheck(db, row, untried || row.problem !== null).catch(
        (error: unknown) => {
          failed++;
          logError("models.check_failed", error, { connectionId: row.id });
        },
      ),
    ),
  );
  return { claimed: rows.length, failed };
}
