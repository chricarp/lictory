import type { Command, Directory } from "@lictory/core/contracts/protocol";
import type { Entities } from "@lictory/core/contracts/optimistic";
import { tr, trServer } from "@lictory/core/i18n/text";

// Local feedback only. The server still validates against current readiness.
export function statusChangeBlocker(
  command: Command,
  entities: Entities,
  directory: Directory,
): string | undefined {
  if (command.type !== "updateWorkItem" || !command.statusId) return;
  const item = entities[`workItem:${command.workItemId}`];
  if (item?.type !== "workItem") return;
  const project = directory.projects.find((p) => p.id === item.projectId);
  const type = directory.types.find(
    (t) => t.id === (command.typeId ?? item.typeId),
  );
  const statuses = directory.statuses.filter(
    (s) => s.projectId === item.projectId,
  );
  const from = statuses.find((s) => s.id === item.statusId);
  const to = statuses.find((s) => s.id === command.statusId && !s.archivedAt);
  if (
    !project ||
    !type ||
    // Nothing gates a specification while Work & Spaces is off.
    directory.parts?.work === false ||
    !from ||
    !to ||
    project.readinessPolicy !== "block" ||
    !type.hasSpecification ||
    item.refinementState === "ready" ||
    from.category === "started" ||
    to.category !== "started" ||
    command.statusId === item.statusId
  )
    return;
  const readiness = entities[`readiness:${item.id}`];
  const failing =
    readiness?.type === "readiness"
      ? readiness.checks
          .filter((check) => !check.passed)
          .map((check) => trServer(check.label))
      : [];
  const key = `${project.key}-${item.number}`;
  if (failing.length)
    return tr(
      "{key} is not ready to start: Outstanding checks: {checks}. Complete the required reviews and readiness checks first.",
      { key, checks: failing.join("; ") },
    );
  const missing = item.readinessTotal - item.readinessPassed;
  const total = item.readinessTotal;
  return item.blockingThreads
    ? tr(
        {
          one: "{key} is not ready to start: {missing} of {total} readiness checks are still missing, {count} blocking discussion. Complete the required reviews and readiness checks first.",
          other:
            "{key} is not ready to start: {missing} of {total} readiness checks are still missing, {count} blocking discussions. Complete the required reviews and readiness checks first.",
        },
        { key, missing, total, count: item.blockingThreads },
      )
    : tr(
        "{key} is not ready to start: {missing} of {total} readiness checks are still missing. Complete the required reviews and readiness checks first.",
        { key, missing, total },
      );
}
