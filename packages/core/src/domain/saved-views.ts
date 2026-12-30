import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  canCurateProjectLists,
  type Directory,
  type SavedViewCommand,
} from "@lictory/core/contracts/protocol";
import { DomainError } from "@lictory/core/domain/errors";
import {
  assertAgentProject,
  type AgentScope,
} from "@lictory/core/factory/authority";
import type { Tx } from "@lictory/core/domain/service";
import { tr } from "@lictory/core/i18n/text";

// Saved views (docs/internals/saved-views.md). Ordinary commands:
// `applyMutation` has taken the organization lock, checked membership and
// the idempotency receipt; this writes `saved_view`, which is itself the
// synchronized shape (the `savedViews` query returns a person's own views
// and the shared ones), in the same transaction. Every read is scoped to
// the organization of the verified session, so a view id from another
// organization is simply not found.

type Context = {
  organizationId: string;
  userId: string;
  admin: boolean;
  roster: Pick<Directory, "projects" | "projectMembers" | "disciplines">;
  // A project-limited agent reaches only the views of its projects.
  agentScope?: AgentScope | null;
};

export async function applySavedViewCommand(
  tx: Tx,
  ctx: Context,
  c: SavedViewCommand,
): Promise<Record<string, unknown> | undefined> {
  switch (c.type) {
    case "saveView": {
      assertAgentProject(ctx.agentScope, c.projectId);
      const project = ctx.roster.projects.find((p) => p.id === c.projectId);
      if (!project)
        throw new DomainError("not_found", tr("This project is unavailable."));
      if (project.archivedAt)
        throw new DomainError(
          "conflict",
          tr("This project is archived. Restore it to save views in it."),
        );
      await tx.insert(s.savedView).values({
        id: c.viewId,
        organizationId: ctx.organizationId,
        projectId: c.projectId,
        ownerId: ctx.userId,
        name: c.name,
        query: c.query,
      });
      return { viewId: c.viewId };
    }
    case "renameView": {
      const view = await editable(tx, ctx, c.viewId);
      if (view.name === c.name) return undefined;
      await tx
        .update(s.savedView)
        .set({ name: c.name })
        .where(scoped(ctx, view.id));
      if (view.shared) await audit(tx, ctx, c, view, { name: view.name });
      return undefined;
    }
    case "setViewShared": {
      const view = await visible(tx, ctx, c.viewId);
      // Keeping one's own view personal needs nothing; anything else about
      // sharing is a curator's, even when it changes nothing. `visible`
      // leaves only the author to share a personal view.
      if (!view.shared && !c.shared) return undefined;
      requireCurator(ctx, view.projectId, c.shared ? "share" : "unshare");
      if (view.shared === c.shared) return undefined;
      // Unsharing hands the view back to its author, who alone can share
      // it again; a view whose author has left would reach nobody.
      if (
        !c.shared &&
        view.ownerId !== ctx.userId &&
        !(await isMember(tx, ctx.organizationId, view.ownerId))
      )
        throw new DomainError(
          "conflict",
          tr(
            "This view's author is no longer in the organization, so nobody could see it after unsharing. Delete it instead.",
          ),
        );
      await tx
        .update(s.savedView)
        .set({ shared: c.shared })
        .where(scoped(ctx, view.id));
      await audit(tx, ctx, c, view, { shared: view.shared, name: view.name });
      return undefined;
    }
    case "deleteView": {
      const view = await editable(tx, ctx, c.viewId);
      await tx.delete(s.savedView).where(scoped(ctx, view.id));
      if (view.shared)
        await audit(tx, ctx, c, view, {
          name: view.name,
          query: view.query,
          ownerId: view.ownerId,
        });
      return undefined;
    }
  }
}

async function isMember(tx: Tx, organizationId: string, userId: string) {
  const [row] = await tx
    .select({ id: s.member.id })
    .from(s.member)
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        eq(s.member.userId, userId),
      ),
    );
  return !!row;
}

const scoped = (ctx: Context, viewId: string) =>
  and(
    eq(s.savedView.organizationId, ctx.organizationId),
    eq(s.savedView.id, viewId),
  );

const notFound = () =>
  new DomainError(
    "not_found",
    tr("This view no longer exists. Reload the list to see the current views."),
  );

// A view the person can see: their own, or one shared in the organization.
// Another person's personal view answers exactly like a missing one.
async function visible(tx: Tx, ctx: Context, viewId: string) {
  const [view] = await tx
    .select()
    .from(s.savedView)
    .where(scoped(ctx, viewId))
    .for("update");
  if (!view || (!view.shared && view.ownerId !== ctx.userId)) throw notFound();
  assertAgentProject(ctx.agentScope, view.projectId);
  // Like saving, changing views waits for an archived project's restore.
  if (ctx.roster.projects.find((p) => p.id === view.projectId)?.archivedAt)
    throw new DomainError(
      "conflict",
      tr("This project is archived. Restore it to change its views."),
    );
  return view;
}

// Personal views are their author's; shared views are the project's.
async function editable(tx: Tx, ctx: Context, viewId: string) {
  const view = await visible(tx, ctx, viewId);
  if (view.shared) requireCurator(ctx, view.projectId, "change");
  return view;
}

function requireCurator(
  ctx: Context,
  projectId: string,
  action: "share" | "unshare" | "change",
) {
  if (canCurateProjectLists(ctx.roster, ctx.userId, ctx.admin, projectId))
    return;
  throw new DomainError(
    "forbidden",
    action === "share"
      ? tr(
          "Project administrators and members whose discipline can change item properties share views with the project.",
        )
      : action === "unshare"
        ? tr(
            "Project administrators and members whose discipline can change item properties stop sharing views.",
          )
        : tr(
            "Project administrators and members whose discipline can change item properties change the project's shared views.",
          ),
  );
}

// Shared views are project configuration: what changed, by whom and what
// it was, in the configuration audit (identifiers and the previous values).
async function audit(
  tx: Tx,
  ctx: Context,
  command: SavedViewCommand,
  view: typeof s.savedView.$inferSelect,
  previous: Record<string, unknown>,
) {
  await tx.insert(s.configurationAudit).values({
    organizationId: ctx.organizationId,
    projectId: view.projectId,
    actorId: ctx.userId,
    action: command.type,
    detail: { command: { ...command, projectId: view.projectId }, previous },
  });
}
