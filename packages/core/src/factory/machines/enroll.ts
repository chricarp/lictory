import { and, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import { machine } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError, requireStep } from "@lictory/core/domain/errors";
import {
  authorize,
  isAdmin,
  type Database,
} from "@lictory/core/domain/service";
import { assertPerson, type AgentScope } from "@lictory/core/factory/authority";
import { runnerEntity } from "@lictory/core/factory/entities";
import {
  harnessOf,
  own,
  type Machine,
} from "@lictory/core/factory/machines/base";
import { columnsOf } from "@lictory/core/factory/machines/heartbeat";
import {
  authenticateRunner,
  endLeases,
  lockRunnerAttempts,
  exchangeToken,
} from "@lictory/core/factory/runners";
import { signalFactory } from "@lictory/core/factory/signals";
import { retryableWrite, projectRunner } from "@lictory/core/factory/store";
import {
  CREDENTIAL_PREFIX,
  NODE_PROTOCOL,
  type enrollRequest,
  type enrollResponse,
} from "@lictory/machine-protocol/protocol";
import { tr } from "@lictory/core/i18n/text";

// Who a machine is, and what people decide about it.

export async function enroll(
  db: Database,
  { token, name, machine: report }: z.output<typeof enrollRequest>,
): Promise<z.input<typeof enrollResponse>> {
  // What its image brings it can use at once. Its first heartbeat says which
  // of the others it has.
  const harnesses = report.harnesses.filter((h) => !h.installed);
  const { row, credential, organizationName } = await exchangeToken(
    db,
    token,
    NODE_PROTOCOL,
    CREDENTIAL_PREFIX,
    {
      name,
      ...columnsOf(report),
      harnesses: harnesses.map(({ id, version }) => ({
        id: harnessOf(id),
        version,
      })),
      report: { ...report, harnesses },
    },
  );
  return {
    nodeId: row.id,
    credential,
    organization: organizationName,
    // Machines of one organization are not grouped.
    pool: "",
  };
}

export async function authenticateMachine(
  db: Database,
  credential: string,
): Promise<Machine | null> {
  const row = await authenticateRunner(db, credential, CREDENTIAL_PREFIX);
  return row?.protocol === NODE_PROTOCOL && row.report
    ? (row as Machine)
    : null;
}

export type MachineStep = "drain" | "resume" | "quarantine";
const did = {
  drain: { action: "runner.drained", state: "draining" },
  resume: { action: "runner.resumed", state: "active" },
  quarantine: { action: "runner.quarantined", state: "quarantined" },
} as const;

// An administrator's step; a personal machine's owner may as well.
export const changeMachine = (
  db: Database,
  actor: { userId: string; agent?: AgentScope | null },
  input: { organizationId: string; runnerId: string; step: MachineStep },
) =>
  retryableWrite(db, input.organizationId, async (tx) => {
    const { organizationId, step } = input;
    assertPerson(actor.agent, "changing a machine");
    const membership = await authorize(tx, actor.userId, organizationId);
    if (step === "quarantine")
      await lockRunnerAttempts(tx, organizationId, input.runnerId);
    const mine = own(s.runner, organizationId, input.runnerId);
    const [row] = await tx
      .select()
      .from(s.runner)
      .where(
        and(
          mine,
          eq(s.runner.protocol, NODE_PROTOCOL),
          isNull(s.runner.revokedAt),
        ),
      )
      .for("update");
    if (!row)
      throw new DomainError("not_found", tr("This machine does not exist."));
    if (!isAdmin(membership) && row.ownerId !== actor.userId)
      throw new DomainError(
        "forbidden",
        tr(
          "Only an organization administrator or the owner of a personal machine can change it.",
        ),
      );
    requireStep(machine, row.state, step);
    const { action, state } = did[step];
    if (row.state === state) return runnerEntity(row);
    const [changed] = await tx
      .update(s.runner)
      .set({ state })
      .where(mine)
      .returning();
    if (step === "quarantine") await endLeases(tx, row);
    await projectRunner(tx, changed!);
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: actor.userId },
      action,
      target: { type: "runner", id: row.id, label: row.name },
      detail: { from: row.state },
    });
    // Its long polls look again, and so do the others for its sessions.
    await signalFactory(tx, { organizationId });
    return runnerEntity(changed!);
  });
