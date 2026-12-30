import { and, eq, inArray } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  projectReadable,
  projectReaders,
} from "@lictory/core/domain/project-access";
import type { Tx } from "@lictory/core/domain/service";
import { knownSessionRepository } from "@lictory/core/factory/ports";
import { tr } from "@lictory/core/i18n/text";

// The members-only project a session without a work item belongs to
// (docs/internals/project-access.md#agents): what it is told and what it
// reports come from the project's conversation, repository, responsibility or
// earlier session, so only the project's readers read it. Null: from none.
export async function sessionProjectOf(
  tx: Tx,
  organizationId: string,
  from: {
    projectId?: string | null;
    channelId?: string | null;
    repositoryId?: string | null;
    repositoryUrl?: string | null;
  },
  people: { requesterId: string; ownerId: string },
): Promise<string | null> {
  const [channel] = from.channelId
    ? await tx
        .select({ projectId: s.channel.projectId })
        .from(s.channel)
        .where(
          and(
            eq(s.channel.organizationId, organizationId),
            eq(s.channel.id, from.channelId),
          ),
        )
    : [];
  const known = (projectId: string | null) =>
    knownSessionRepository(tx, {
      organizationId,
      projectId,
      repositoryId: null,
      repositoryUrl: from.repositoryUrl ?? null,
    });
  const repositoryId =
    from.repositoryId ??
    (from.repositoryUrl ? (await known(null))?.id : undefined);
  // An address everyone may know nothing of is looked for in the members-only
  // projects of the person who states it. To anyone else it stays unknown.
  if (from.repositoryUrl && !repositoryId)
    for (const { projectId } of await tx
      .selectDistinct({ projectId: s.project.id })
      .from(s.project)
      .innerJoin(
        s.codeRepositoryProject,
        and(
          eq(s.codeRepositoryProject.organizationId, s.project.organizationId),
          eq(s.codeRepositoryProject.projectId, s.project.id),
        ),
      )
      .where(
        and(
          eq(s.project.organizationId, organizationId),
          eq(s.project.visibility, "members"),
          projectReadable(people.requesterId, organizationId, s.project.id),
        ),
      )
      .orderBy(s.project.id))
      if (await known(projectId)) {
        await requireSessionReaders(tx, organizationId, projectId, people);
        return projectId;
      }
  const served = repositoryId
    ? await tx
        .select({ projectId: s.codeRepositoryProject.projectId })
        .from(s.codeRepositoryProject)
        .where(
          and(
            eq(s.codeRepositoryProject.organizationId, organizationId),
            eq(s.codeRepositoryProject.repositoryId, repositoryId),
          ),
        )
    : [];
  const named = [from.projectId, channel?.projectId].filter(
    (id): id is string => !!id,
  );
  const ids = [...named, ...served.map((r) => r.projectId)];
  if (!ids.length) return null;
  const apart = new Set(
    (
      await tx
        .select({ id: s.project.id })
        .from(s.project)
        .where(
          and(
            eq(s.project.organizationId, organizationId),
            inArray(s.project.id, ids),
            eq(s.project.visibility, "members"),
          ),
        )
    ).map((p) => p.id),
  );
  const own = named.find((id) => apart.has(id));
  if (own) {
    await requireSessionReaders(tx, organizationId, own, people);
    return own;
  }
  // A repository serving an open project as well is everyone's.
  if (!served.length || served.some((r) => !apart.has(r.projectId)))
    return null;
  for (const { projectId } of served) {
    const readers = await projectReaders(tx, organizationId, projectId, [
      people.requesterId,
      people.ownerId,
    ]);
    if (
      readers.includes(people.requesterId) &&
      readers.includes(people.ownerId)
    )
      return projectId;
  }
  throw new DomainError("not_found", tr("This repository is unavailable."));
}

// Whoever starts the session and whoever its agent acts for both read its
// project: an agent never exceeds its owner.
export async function requireSessionReaders(
  tx: Tx,
  organizationId: string,
  projectId: string,
  people: { requesterId: string; ownerId: string },
) {
  const readers = await projectReaders(tx, organizationId, projectId, [
    people.requesterId,
    people.ownerId,
  ]);
  if (!readers.includes(people.requesterId))
    throw new DomainError("not_found", tr("This work item is unavailable."));
  if (!readers.includes(people.ownerId))
    throw new DomainError(
      "conflict",
      tr(
        "This agent's owner is not in the project, so the agent cannot work there. Add them to the project or choose another agent.",
      ),
    );
}
