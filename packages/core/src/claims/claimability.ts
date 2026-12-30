import type {
  EntityOf,
  ReadinessPolicy,
  StatusCategory,
} from "@lictory/core/contracts/protocol";
import { msg, tr, trc, type Message } from "@lictory/core/i18n/text";

// Whether an agent may claim a work item, computed in one place: the claim
// transaction enforces it, `listClaimableItems` and the Factory queue show
// it, and the browser explains it from its synchronized store. Pure: every
// caller gathers the facts its own way (docs/internals/claims.md).

export type ClaimabilityItem = Pick<
  EntityOf<"workItem">,
  | "id"
  | "projectId"
  | "typeId"
  | "parentId"
  | "number"
  | "statusId"
  | "refinementState"
  | "committedRevisionId"
  | "committedRevisionNumber"
  | "revisionId"
  | "revisionNumber"
  | "readinessPassed"
  | "readinessTotal"
  | "archivedAt"
>;

export type ClaimabilityFacts = {
  project: {
    id: string;
    key: string;
    readinessPolicy: ReadinessPolicy;
    archivedAt: string | null;
  };
  // Any item of the organization (parents, blockers), by id.
  item(id: string): ClaimabilityItem | undefined;
  // KEY-number of any item, for messages.
  key(item: ClaimabilityItem): string;
  category(statusId: string): StatusCategory | undefined;
  statusName(statusId: string): string | undefined;
  hasSpecification(typeId: string): boolean;
  // A container type (Epic by default, `isTopLevel`): it groups
  // implementation work; agents take its children, never the container.
  container(typeId: string): boolean;
  // Items with a `blocks` relation to this item.
  blockers(itemId: string): string[];
  // Whether a project exists only for its members. Its items never hold
  // another project's work, whose people could not be told why.
  membersOnly(projectId: string): boolean;
  // The item's live claim, if any (expired leases do not hold).
  liveClaim(
    itemId: string,
  ): { leaseExpiresAt: string; state: string; agentName: string } | undefined;
  // The project has an active status in the started category.
  hasStartedStatus: boolean;
  // Open and merged pull requests linked to the item, from the Code
  // module's mirror. Optional: a caller without code evidence leaves it
  // out, and callers may supply it only for items otherwise claimable.
  linkedPullRequests?(itemId: string): LinkedPullRequestFact[];
  now: Date;
};

export type LinkedPullRequestFact = {
  number: number | null;
  state: "open" | "merged" | "closed";
  // Opened from an agent session of this factory: agent work the factory
  // may take again once that session's claim ended (a retry).
  openedByAgent: boolean;
  // Who opened it, in words: a member's name or the host login.
  author: string | null;
  // The author is a host login no member has linked.
  unlinkedLogin?: boolean;
};

export const claimRefusalCodes = [
  "project_archived",
  "archived",
  "status_not_claimable",
  "container",
  "claimed",
  "blocked_by",
  "scope_not_accepted",
  "not_ready",
  "parent_scope_not_accepted",
  "parent_not_ready",
  "parent_closed",
  "not_selected",
  "no_started_status",
  "pull_request_linked",
] as const;
export type ClaimRefusalCode = (typeof claimRefusalCodes)[number];

export type ClaimRefusal = {
  code: ClaimRefusalCode;
  // In people's words: the browser shows it as it is.
  message: string;
  // The capability that clears it, for agents (MCP), who act by name.
  command?: string;
  // Items the reason names (blockers, the parent specification).
  itemIds?: string[];
};

// Where the item stands for the Factory queue.
// - claimable: an agent can claim it now.
// - claimed: a live claim holds it.
// - needs_agreement: a person has to accept scope or select the work.
// - blocked: agreed, but something else must happen first.
// - outside: not delivery the factory takes (started, closed, archived, an
//   agreed container such as an Epic).
export type ClaimStage =
  "claimable" | "claimed" | "needs_agreement" | "blocked" | "outside";

export type Claimability = {
  claimable: boolean;
  stage: ClaimStage;
  reasons: ClaimRefusal[];
};

const outsideCodes: ClaimRefusalCode[] = [
  "project_archived",
  "archived",
  "status_not_claimable",
];
const agreementCodes: ClaimRefusalCode[] = [
  "scope_not_accepted",
  "parent_scope_not_accepted",
  "not_selected",
];

const startable: StatusCategory[] = ["backlog", "unstarted"];

const categoryWords: Record<StatusCategory, Message> = {
  backlog: msg("backlog", "status category"),
  unstarted: msg("unstarted", "status category"),
  started: msg("started", "status category"),
  done: msg("done", "status category"),
  canceled: msg("canceled", "status category"),
};
const policyWords: Record<ReadinessPolicy, Message> = {
  off: msg("off", "readiness policy"),
  warn: msg("warn", "readiness policy"),
  block: msg("block", "readiness policy"),
};

// An accepted agreement keeps covering its work while an amendment is
// refined (delivery.md, "Agreed and delivered scope"); otherwise readiness
// must hold unless the project's readiness policy is off. Agents never take
// the `warn` exception a person can take.
function readinessHolds(
  spec: ClaimabilityItem,
  policy: ReadinessPolicy,
): boolean {
  if (policy === "off") return true;
  if (spec.refinementState === "ready") return true;
  return Boolean(
    spec.committedRevisionId && spec.committedRevisionId !== spec.revisionId,
  );
}

export function claimability(
  item: ClaimabilityItem,
  facts: ClaimabilityFacts,
): Claimability {
  const reasons: ClaimRefusal[] = [];
  const own = facts.key(item);
  const { project } = facts;
  const categoryWord = (word: StatusCategory) =>
    trc("status category", categoryWords[word]);
  const readinessPolicy = trc(
    "readiness policy",
    policyWords[project.readinessPolicy],
  );
  const refuse = (
    code: ClaimRefusalCode,
    message: string,
    itemIds?: string[],
    command?: string,
  ) =>
    reasons.push({
      code,
      message,
      ...(itemIds ? { itemIds } : {}),
      ...(command ? { command } : {}),
    });

  if (project.archivedAt)
    refuse(
      "project_archived",
      tr("{name} is archived.", { name: project.key }),
    );
  if (item.archivedAt)
    refuse("archived", tr("{name} is archived.", { name: own }));
  const category = facts.category(item.statusId);
  const status = facts.statusName(item.statusId);
  if (!category || !startable.includes(category))
    refuse(
      "status_not_claimable",
      status
        ? category
          ? tr(
              "{item} is {status} ({category}). Only work that has not started can be claimed.",
              { item: own, status, category: categoryWord(category) },
            )
          : tr(
              "{item} is {status}. Only work that has not started can be claimed.",
              { item: own, status },
            )
        : tr(
            "{item} is in an unknown status. Only work that has not started can be claimed.",
            { item: own },
          ),
    );
  if (facts.container(item.typeId))
    refuse(
      "container",
      tr("{item} groups implementation work. Agents claim the work under it.", {
        item: own,
      }),
    );
  const claim = facts.liveClaim(item.id);
  // A waiting claim holds the item without a lease; others until it ends.
  if (
    claim &&
    (claim.state === "waiting" || new Date(claim.leaseExpiresAt) > facts.now)
  )
    refuse(
      "claimed",
      claim.state === "waiting"
        ? tr(
            "{item} is claimed by {agent}, which is waiting on a question to people.",
            { item: own, agent: claim.agentName },
          )
        : tr("{item} is claimed by {agent} until {time}.", {
            item: own,
            agent: claim.agentName,
            time: claim.leaseExpiresAt,
          }),
    );

  const blocking = facts
    .blockers(item.id)
    .map((id) => facts.item(id))
    .filter((b): b is ClaimabilityItem => Boolean(b && !b.archivedAt))
    .filter(
      (b) => b.projectId === item.projectId || !facts.membersOnly(b.projectId),
    )
    .filter((b) => facts.category(b.statusId) !== "done");
  if (blocking.length)
    refuse(
      "blocked_by",
      tr("Blocked by {items}. Every item that blocks it must be done first.", {
        items: blocking
          .map((b) => {
            const state = facts.category(b.statusId);
            return state === "canceled"
              ? tr(
                  "{item} (canceled: remove the relation if it no longer applies)",
                  { item: facts.key(b) },
                )
              : `${facts.key(b)} (${facts.statusName(b.statusId) ?? (state ? categoryWord(state) : trc("status category", "unknown"))})`;
          })
          .join(", "),
      }),
      blocking.map((b) => b.id),
    );

  if (facts.hasSpecification(item.typeId)) {
    if (!item.committedRevisionId)
      refuse(
        "scope_not_accepted",
        tr(
          "Agents start {item} once a person accepts revision {revision} for delivery.",
          { item: own, revision: item.revisionNumber },
        ),
        undefined,
        "acceptDeliveryScope",
      );
    else if (!readinessHolds(item, project.readinessPolicy))
      refuse(
        "not_ready",
        tr(
          "{item} is not ready ({passed}/{total} readiness checks pass) and {project}'s readiness policy ({policy}) gates starting work.",
          {
            item: own,
            passed: item.readinessPassed,
            total: item.readinessTotal,
            project: project.key,
            policy: readinessPolicy,
          },
        ),
      );
  } else {
    // Plain work is covered by its nearest specification ancestor's
    // accepted scope. Independent plain work needs a person to select it.
    let ancestor: ClaimabilityItem | undefined;
    const seen = new Set<string>();
    let parentId = item.parentId;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = facts.item(parentId);
      if (!parent) break;
      if (facts.hasSpecification(parent.typeId)) {
        ancestor = parent;
        break;
      }
      parentId = parent.parentId;
    }
    if (!ancestor) {
      if (category === "backlog")
        refuse(
          "not_selected",
          tr(
            "{item} has no specification and sits in the backlog. Move it to an unstarted status (such as Todo) to make it available to agents.",
            { item: own },
          ),
        );
    } else {
      const parentKey = facts.key(ancestor);
      const parentCategory = facts.category(ancestor.statusId);
      const values = { parent: parentKey, item: own };
      if (
        ancestor.archivedAt ||
        parentCategory === "done" ||
        parentCategory === "canceled"
      )
        refuse(
          "parent_closed",
          ancestor.archivedAt
            ? tr(
                "Its specification {parent} is archived. Reopen it or move {item} before agents work on it.",
                values,
              )
            : parentCategory === "done"
              ? tr(
                  "Its specification {parent} is done. Reopen it or move {item} before agents work on it.",
                  values,
                )
              : tr(
                  "Its specification {parent} is canceled. Reopen it or move {item} before agents work on it.",
                  values,
                ),
          [ancestor.id],
        );
      else if (!ancestor.committedRevisionId)
        refuse(
          "parent_scope_not_accepted",
          tr(
            "Agents start {item} once a person accepts its specification {parent} for delivery.",
            values,
          ),
          [ancestor.id],
        );
      else if (!readinessHolds(ancestor, project.readinessPolicy))
        refuse(
          "parent_not_ready",
          tr(
            "Its specification {parent} is not ready ({passed}/{total} readiness checks pass) and {project}'s readiness policy ({policy}) gates starting work.",
            {
              parent: parentKey,
              passed: ancestor.readinessPassed,
              total: ancestor.readinessTotal,
              project: project.key,
              policy: readinessPolicy,
            },
          ),
          [ancestor.id],
        );
    }
  }
  // Work someone is already doing: a pull request a person opened (not an
  // agent session of this factory) is linked, open or merged. The
  // dispatcher leaves it alone; a person can still start an agent on it.
  const human = (facts.linkedPullRequests?.(item.id) ?? []).find(
    (pr) => pr.state !== "closed" && !pr.openedByAgent,
  );
  if (human) {
    // Said as facts the board shows too (the pull request and the item's
    // status), never "someone is doing this work" beside a card still in a
    // not-started column: the status is a person's to move.
    const unstarted = ["backlog", "unstarted"].includes(
      facts.category(item.statusId) ?? "",
    );
    const number =
      human.number === null ? trc("pull request", "one") : `#${human.number}`;
    const values = {
      pullRequest: human.author
        ? tr("{pullRequest} by {author}", {
            pullRequest: number,
            author: human.author,
          })
        : number,
    };
    refuse(
      "pull_request_linked",
      [
        human.state === "merged"
          ? tr(
              "A person's pull request is linked: {pullRequest} (merged), so agents leave it to people.",
              values,
            )
          : tr(
              "A person's pull request is linked: {pullRequest} (open), so agents leave it to people.",
              values,
            ),
        human.unlinkedLogin && human.author
          ? tr("{author} is a code host login no member has linked.", {
              author: human.author,
            })
          : null,
        status && unstarted
          ? tr("It is still in {status}: move it when that work starts.", {
              status,
            })
          : null,
      ]
        .filter(Boolean)
        .join(" "),
    );
  }
  if (!facts.hasStartedStatus)
    refuse(
      "no_started_status",
      tr(
        "{project}'s workflow has no active started status to move claimed work into. A project administrator adds one under Workflow.",
        { project: project.key },
      ),
    );

  const codes = new Set(reasons.map((r) => r.code));
  const stage: ClaimStage = !reasons.length
    ? "claimable"
    : codes.has("claimed")
      ? "claimed"
      : outsideCodes.some((c) => codes.has(c))
        ? "outside"
        : agreementCodes.some((c) => codes.has(c))
          ? "needs_agreement"
          : // An agreed container is not the factory's work; its children are.
            codes.has("container")
            ? "outside"
            : "blocked";
  return { claimable: reasons.length === 0, stage, reasons };
}
