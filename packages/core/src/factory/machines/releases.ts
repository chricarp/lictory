import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Tx } from "@lictory/core/domain/service";
import {
  liveStates,
  own,
  type Machine,
} from "@lictory/core/factory/machines/base";
import { ONLINE_SECONDS } from "@lictory/machine-protocol/protocol";
import { releaseFile } from "@lictory/machine-protocol/releases";

// The API serves this build at the versioned download path.
export function machineRelease(folder = "apps/machine/dist") {
  const manifest = join(folder, "release.json");
  if (!existsSync(manifest)) return null;
  const { version, sha256 } = releaseFile.parse(
    JSON.parse(readFileSync(manifest, "utf8")),
  );
  const bytes = readFileSync(join(folder, "machine.tar.gz"));
  if (createHash("sha256").update(bytes).digest("hex") !== sha256)
    throw new Error(
      "The machine bundle does not match release.json. Rebuild the bundle.",
    );
  return { version, sha256 };
}
const configured = machineRelease();

// Serialize offers per organization while the heartbeat holds its machine.
// A failed trial stops rollout. A second silent trial does too.
export async function offerUpdate(
  tx: Tx,
  row: Machine,
  release: { version: string; sha256: string } | null = configured,
) {
  if (
    !release ||
    !row.report.updates ||
    row.report.updating ||
    row.report.version === release.version
  )
    return;
  const { version, sha256 } = release;
  const { organizationId } = row;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${"machine-update:" + organizationId}))`,
  );
  const machines = await tx
    .select({
      id: s.runner.id,
      report: s.runner.report,
      online: sql<boolean>`${s.runner.lastSeenAt} > now() - make_interval(secs => ${ONLINE_SECONDS})`,
      busy: sql<boolean>`exists (select 1 from ${s.sessionAttempt} a where a.organization_id = ${organizationId} and a.runner_id = ${s.runner.id} and a.state in ${liveStates})`,
    })
    .from(s.runner)
    .where(
      and(
        eq(s.runner.organizationId, organizationId),
        eq(s.runner.protocol, 2),
        isNull(s.runner.revokedAt),
        ne(s.runner.state, "quarantined"),
      ),
    );
  const online = machines.filter((m) => m.online);
  const self = online.find((m) => m.id === row.id);
  if (!self || machines.some((m) => m.report?.updateFailed === version)) return;
  const underway = online.some((m) => m.report?.updating);
  if (!online.some((m) => m.report?.version === version)) {
    if (
      underway ||
      machines.filter((m) => !m.online && m.report?.updating === version)
        .length > 1
    )
      return;
  }
  if (
    self.busy &&
    (underway ||
      online.some(
        (m) => !m.busy && m.report?.updates && m.report.version !== version,
      ))
  )
    return;
  await tx
    .update(s.runner)
    .set({ report: { ...row.report, updating: version } })
    .where(own(s.runner, organizationId, row.id));
  return { version, sha256 };
}
