import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  iterationLabel,
  type LabelColor,
  type RefinementState,
  type StatusCategory,
  type WorkItem,
} from "@lictory/core/contracts/protocol";
import { paths } from "@lictory/core/lib/paths";
import { identifier, typeOf } from "@lictory/core/lib/work-items";
import { useOptionalWorkspace } from "@lictory/platform/components/workspace/provider";
import { mayName } from "@lictory/platform/components/workspace/readers";
import { useOptionalSpaceIndex } from "@lictory/platform/components/spaces/store";
import { ancestorsOf, type Space } from "@lictory/platform/data/spaces";
import { ItemContext } from "@lictory/platform/components/items/item-context";
import { tr } from "@lictory/core/i18n/text";

// What a reference shows, resolved against what I may read now. A target I
// cannot read resolves to undefined: chips then show only the label stored
// in the content, never more. Nothing here is fetched: items, pages and the
// open item's decisions are already synchronized for me.

export type ItemReference = {
  id: string;
  projectId: string;
  key: string;
  title: string;
  href: string | undefined;
  typeName: string;
  // Delivery status as the rest of Work shows it: the workflow status.
  status: {
    label: string;
    category: StatusCategory | undefined;
    color?: LabelColor;
  };
  refinement: RefinementState | null;
  readiness: { passed: number; total: number; blocked: boolean } | null;
  owner: string | null;
  iteration: string | null;
  archived: boolean;
};

export type PageReference = {
  id: string;
  title: string;
  href: string;
  space: Pick<Space, "id" | "name" | "icon" | "accessMode">;
  // Ancestor page titles, outermost first.
  path: string[];
  publishedCommitId: string;
  publishedAt: string;
  publishedBy: string | null;
  archived: boolean;
};

export type DecisionReference = {
  id: string;
  title: string;
  itemKey: string | null;
  itemHref: string | null;
  revisionNumber: number | null;
};

type Resolver = {
  item: (id: string) => ItemReference | undefined;
  // The item a key such as PAY-142 names now (keys follow moves).
  itemByKey: (key: string) => ItemReference | undefined;
  page: (id: string) => PageReference | undefined;
  // Items the readers of a place see, for the "#" picker.
  items: (place: string | null) => readonly {
    id: string;
    key: string;
    title: string;
    archived: boolean;
  }[];
  // Pages the readers of a place see, for the "[[" picker.
  pages: (place: string | null) => readonly {
    id: string;
    title: string;
    space: string;
    // Ancestor page titles, outermost first.
    path: readonly string[];
    publishedCommitId: string;
    archived: boolean;
  }[];
  organizationId: string | null;
};

const empty: Resolver = {
  item: () => undefined,
  itemByKey: () => undefined,
  page: () => undefined,
  items: () => [],
  pages: () => [],
  organizationId: null,
};

// A list built once per place.
function narrowed<T>(build: (place: string | null) => readonly T[]) {
  const lists = new Map<string | null, readonly T[]>();
  return (place: string | null) => {
    const list = lists.get(place) ?? build(place);
    lists.set(place, list);
    return list;
  };
}

const ResolverContext = createContext<Resolver | null>(null);

function useResolverValue(enabled = true): Resolver {
  const workspace = useOptionalWorkspace();
  const index = useOptionalSpaceIndex();
  const items = workspace?.items;
  const projects = workspace?.projects;
  const known = workspace?.directory.projects;
  const delivery = workspace?.delivery;
  const memberName = workspace?.memberName;
  const slug = workspace?.organization.slug;
  const organizationId = workspace?.organization.id ?? null;
  return useMemo<Resolver>(() => {
    if (
      !enabled ||
      !items ||
      !projects ||
      !known ||
      !delivery ||
      !memberName ||
      !slug
    )
      return empty;
    const itemById = new Map(items.map((i) => [i.id, i]));
    const projectById = new Map(projects.map((p) => [p.id, p]));
    const resolved = new Map<string, ItemReference>();
    const keyOf = (item: WorkItem) =>
      identifier(projectById.get(item.projectId), item.number);
    const item = (id: string) => {
      const cached = resolved.get(id);
      if (cached) return cached;
      const found = itemById.get(id);
      if (!found) return undefined;
      const project = projectById.get(found.projectId);
      const type = typeOf(delivery, found);
      const key = keyOf(found);
      const status = delivery.statuses.get(found.statusId);
      const iteration = found.iterationId
        ? delivery.iterations.get(found.iterationId)
        : undefined;
      const reference: ItemReference = {
        id: found.id,
        projectId: found.projectId,
        key,
        title: found.title,
        href: project ? paths.item(slug, project.key, key) : undefined,
        typeName: type.name,
        status: {
          label: status?.name ?? tr("Unknown status"),
          category: status?.category,
          color: status?.color,
        },
        refinement: type.hasSpecification ? found.refinementState : null,
        readiness:
          type.hasSpecification && found.readinessTotal > 0
            ? {
                passed: found.readinessPassed,
                total: found.readinessTotal,
                blocked: found.blockingThreads > 0,
              }
            : null,
        owner: found.assigneeId ? memberName(found.assigneeId) : null,
        iteration: iteration
          ? iterationLabel(iteration, project?.iterationMode)
          : null,
        archived: Boolean(found.archivedAt),
      };
      resolved.set(id, reference);
      return reference;
    };
    const page = (id: string): PageReference | undefined => {
      const found = index?.pageById.get(id);
      const space = found ? index?.spaceById.get(found.spaceId) : undefined;
      if (!found || !space || !index) return undefined;
      return {
        id: found.id,
        title: found.title,
        href: paths.spacePage(slug, space.slug, found.id),
        space,
        path: ancestorsOf(index.pageById, found.id).map((p) => p.title),
        publishedCommitId: found.publishedCommitId,
        publishedAt: found.updatedAt,
        publishedBy: found.publishedById
          ? memberName(found.publishedById)
          : null,
        archived: Boolean(found.archivedAt ?? space.archivedAt),
      };
    };
    let idByKey: Map<string, string> | undefined;
    return {
      item,
      itemByKey: (key) => {
        idByKey ??= new Map(items.map((i) => [keyOf(i).toUpperCase(), i.id]));
        const id = idByKey.get(key.toUpperCase());
        return id ? item(id) : undefined;
      },
      page,
      items: narrowed((place) =>
        items
          .filter((i) => mayName({ projects: known }, place, i.projectId))
          .map((i) => ({
            id: i.id,
            key: keyOf(i),
            title: i.title,
            archived: Boolean(i.archivedAt),
          })),
      ),
      pages: narrowed((place) =>
        [...(index?.pageById.values() ?? [])].flatMap((p) => {
          const space = index?.spaceById.get(p.spaceId);
          return space && mayName({ projects: known }, place, space.projectId)
            ? {
                id: p.id,
                title: p.title,
                space: space.name,
                path: ancestorsOf(index!.pageById, p.id).map((a) => a.title),
                publishedCommitId: p.publishedCommitId,
                archived: Boolean(p.archivedAt ?? space.archivedAt),
              }
            : [];
        }),
      ),
      organizationId,
    };
  }, [
    enabled,
    items,
    projects,
    known,
    delivery,
    memberName,
    slug,
    index,
    organizationId,
  ]);
}

/**
 * Resolves references for everything below it once (chips re-render when
 * items or pages change, never the documents around them). Optional: a chip
 * outside it resolves on its own.
 */
export function ReferencesProvider({ children }: { children: ReactNode }) {
  const value = useResolverValue();
  return (
    <ResolverContext.Provider value={value}>
      {children}
    </ResolverContext.Provider>
  );
}

export function useReferences(): Resolver {
  const provided = useContext(ResolverContext);
  // Hooks run unconditionally; only without a provider does this one build
  // the lookups (a provider already resolves for everything below it).
  const own = useResolverValue(!provided);
  return provided ?? own;
}

/**
 * A recorded decision from the open item's history (already synchronized),
 * or undefined: elsewhere the chip shows its stored label and the card asks
 * the server.
 */
export function useLocalDecision(id: string): DecisionReference | undefined {
  const item = useContext(ItemContext);
  const resolver = useReferences();
  return useMemo(() => {
    const decision = item?.entities.find(
      (e) => e.type === "decision" && e.id === id,
    );
    if (decision?.type !== "decision") return undefined;
    const revision = item?.entities.find(
      (e) => e.type === "revision" && e.id === decision.revisionId,
    );
    const owner = resolver.item(decision.workItemId);
    return {
      id: decision.id,
      title: decision.title,
      itemKey: owner?.key ?? null,
      itemHref: owner?.href ?? null,
      revisionNumber: revision?.type === "revision" ? revision.number : null,
    };
  }, [item?.entities, id, resolver]);
}
