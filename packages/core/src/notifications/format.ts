import { paths } from "@lictory/core/lib/paths";
import { sessionTitle } from "@lictory/core/factory/entities";
import {
  notificationKinds,
  type NotificationKind,
} from "@lictory/core/notifications/catalog";
import type { CodeWriteKind } from "@lictory/core/db/code-schema";
import { summaryText } from "@lictory/core/code/write-summary";
import {
  intlLocale,
  tr,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";

// A kind stored by a newer or older version has no sentence below.
function kindLabel(kind: string) {
  const kinds: Partial<Record<string, { label: Message }>> = notificationKinds;
  const label = kinds[kind]?.label;
  return label ? tr(label) : tr("Notification");
}

// One sentence per notification, shared by the inbox and email. Pure: the
// caller supplies names so both server and client can render.
export type NotificationView = {
  kind: string;
  detail: Record<string, unknown>;
};

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
// Agent session titles stored before the mention fix read "@@forge".
const titled = (v: unknown) => {
  const title = str(v);
  return title && sessionTitle(title);
};
const num = (v: unknown) =>
  typeof v === "number" || typeof v === "string" ? String(v) : "?";

// The channel a message is in, or null for a direct message.
const channelOf = (d: Record<string, unknown>) =>
  d.channelKind === "direct" ? null : str(d.channelName);

// A sentence Lictory wrote and stored: a reason, an error.
const stored = (v: unknown) => {
  const text = str(v);
  return text && trServer(text);
};

// What a refused code write was to do. Older notices name no kind.
const writeText = (d: Record<string, unknown>, summary: string) =>
  str(d.kind)
    ? summaryText({ kind: d.kind as CodeWriteKind, summary })
    : trServer(summary);

// The day an organization is deleted, in UTC as its members are told.
function deletionDay(d: Record<string, unknown>) {
  const at = str(d.deleteAfter);
  return at
    ? new Date(at).toLocaleDateString(intlLocale(), {
        dateStyle: "long",
        timeZone: "UTC",
      })
    : str(d.deleteDay);
}

// Quotes a title; quotation marks inside it become single ones, so a
// suggestion titled “Change “up to”” never ends in two closing marks.
function quote(text: string | null | undefined) {
  const inner = (text ?? "").replace(/[“"](?=\S)/g, "‘").replace(/[”"]/g, "’");
  return `“${inner}”`;
}

export function describeNotification(
  n: NotificationView,
  actor: string,
): { headline: string; body: string | null } {
  const d = n.detail;
  const item = str(d.itemKey) ?? tr("an item");
  const page = str(d.pageTitle) ? quote(str(d.pageTitle)) : tr("a page");
  const excerpt = str(d.excerpt);
  const count = typeof d.count === "number" ? d.count : 1;
  const responsibility = str(d.responsibility);
  const suggestion = str(d.suggestionTitle)
    ? quote(str(d.suggestionTitle))
    : tr("a suggestion");
  const proposed = quote(str(d.pullRequestTitle) ?? tr("Proposed change"));
  const channel = channelOf(d);
  const agentName = str(d.agentName) ?? tr("An agent");
  const organizationName = str(d.organizationName) ?? tr("the organization");
  switch (n.kind as NotificationKind) {
    case "review_requested":
      return {
        headline: responsibility
          ? tr("{actor} requested {responsibility} review of {item}", {
              actor,
              responsibility,
              item,
            })
          : tr("{actor} requested review of {item}", { actor, item }),
        body: d.revision
          ? d.required
            ? tr("Revision {revision} · required", {
                revision: num(d.revision),
              })
            : tr("Revision {revision}", { revision: num(d.revision) })
          : null,
      };
    case "review_cancelled":
      return {
        headline: responsibility
          ? tr("{actor} cancelled the {responsibility} review of {item}", {
              actor,
              responsibility,
              item,
            })
          : tr("{actor} cancelled the review of {item}", { actor, item }),
        body: null,
      };
    case "review_decided":
      return {
        headline:
          d.decision === "approved"
            ? tr("{actor} approved {item}", { actor, item })
            : d.decision === "changes_requested"
              ? tr("{actor} requested changes on {item}", { actor, item })
              : tr("{actor} revoked approval of {item}", { actor, item }),
        body: responsibility
          ? tr("{responsibility} review · revision {revision}", {
              responsibility,
              revision: num(d.revision),
            })
          : null,
      };
    case "approval_invalidated":
      return {
        headline: tr("Your approval of {item} needs review again", { item }),
        body: str(d.pullRequestTitle)
          ? tr("{actor} changed the proposed change {pullRequestTitle}.", {
              actor,
              pullRequestTitle: quote(str(d.pullRequestTitle)),
            })
          : tr("{actor} revised the specification to revision {revision}.", {
              actor,
              revision: num(d.revision),
            }),
      };
    case "specification_revised":
      return {
        headline: tr("{actor} revised {item} (revision {revision})", {
          actor,
          item,
          revision: num(d.revision),
        }),
        body: str(d.summary),
      };
    case "item_ready":
      return {
        headline: tr("{item} is ready", { item }),
        body: tr("All readiness checks pass."),
      };
    case "item_unready":
      return {
        headline: tr("{item} is no longer ready", { item }),
        body: tr("A readiness check failed again."),
      };
    case "mentioned":
      return {
        headline: tr("{actor} mentioned you on {item}", { actor, item }),
        body: excerpt,
      };
    case "blocking_thread":
      return {
        headline: d.marked
          ? tr("{actor} marked a discussion on {item} as blocking", {
              actor,
              item,
            })
          : tr("{actor} opened a blocking discussion on {item}", {
              actor,
              item,
            }),
        body: excerpt,
      };
    case "thread_opened":
      return {
        headline: tr("{actor} started a discussion on {item}", { actor, item }),
        body: excerpt,
      };
    case "thread_reply":
      return {
        headline: tr("{actor} replied on {item}", { actor, item }),
        body: excerpt,
      };
    case "thread_resolved":
      return {
        headline: d.resolved
          ? tr("{actor} resolved a discussion on {item}", { actor, item })
          : tr("{actor} reopened a discussion on {item}", { actor, item }),
        body: null,
      };
    case "pull_request_review_requested":
      return {
        headline: responsibility
          ? tr(
              "{actor} requested {responsibility} review of the proposed change {title} on {item}",
              { actor, responsibility, title: proposed, item },
            )
          : tr(
              "{actor} requested review of the proposed change {title} on {item}",
              { actor, title: proposed, item },
            ),
        body: null,
      };
    case "pull_request_decided": {
      const values = { actor, title: proposed, item };
      return {
        headline:
          d.decision === "approve"
            ? tr(
                "{actor} approved the proposed change {title} on {item}",
                values,
              )
            : d.decision === "revoke"
              ? tr(
                  "{actor} revoked their review of the proposed change {title} on {item}",
                  values,
                )
              : tr(
                  "{actor} requested changes on the proposed change {title} on {item}",
                  values,
                ),
        body: responsibility,
      };
    }
    case "pull_request_mergeable":
      return {
        headline: tr(
          "The proposed change {title} on {item} is ready to apply",
          {
            title: proposed,
            item,
          },
        ),
        body: null,
      };
    case "pull_request_merged": {
      const target = str(d.target);
      return {
        headline: tr("{actor} applied the proposed change {title} on {item}", {
          actor,
          title: proposed,
          item,
        }),
        body:
          target === "main"
            ? tr("Applied to the specification")
            : target && tr("Applied to {target}", { target }),
      };
    }
    case "suggestion_review_requested":
      return {
        headline: tr("{actor} asked you to review {suggestion} on {item}", {
          actor,
          suggestion,
          item,
        }),
        body: null,
      };
    case "suggestion_decided":
      return {
        headline:
          d.decision === "approved"
            ? tr("{actor} approved {suggestion} on {item}", {
                actor,
                suggestion,
                item,
              })
            : tr("{actor} requested changes on {suggestion} on {item}", {
                actor,
                suggestion,
                item,
              }),
        body: d.version
          ? tr("Version {version}", { version: num(d.version) })
          : null,
      };
    case "suggestion_updated":
      return {
        headline: tr("{actor} updated {suggestion} on {item}", {
          actor,
          suggestion,
          item,
        }),
        body: tr("Version {version} needs your review.", {
          version: num(d.version),
        }),
      };
    case "suggestion_merged":
      return {
        headline: d.merged
          ? tr("{actor} accepted {suggestion} on {item}", {
              actor,
              suggestion,
              item,
            })
          : tr("{actor} rejected {suggestion} on {item}", {
              actor,
              suggestion,
              item,
            }),
        body: null,
      };
    case "assigned":
      return {
        headline: tr("{actor} assigned {item} to you", { actor, item }),
        body: null,
      };
    case "status_changed": {
      const to = str(d.to);
      const from = str(d.from);
      return {
        headline: to
          ? tr("{actor} moved {item} to {to}", { actor, item, to })
          : tr("{actor} moved {item} to a new status", { actor, item }),
        body: from && tr("From {from}", { from }),
      };
    }
    case "item_archived":
      return {
        headline: d.archived
          ? tr("{actor} archived {item}", { actor, item })
          : tr("{actor} restored {item}", { actor, item }),
        body: null,
      };
    case "relation_blocked":
      return {
        headline: tr("{item} is now blocked by {blockerKey}", {
          item,
          blockerKey: str(d.blockerKey) ?? tr("another item"),
        }),
        body: null,
      };
    case "iteration_started":
      return {
        headline: tr("{iterationName} started", {
          iterationName: str(d.iterationName) ?? tr("A sprint"),
        }),
        body: str(d.projectName) ?? str(d.teamName),
      };
    case "iteration_completed": {
      const carried = d.carriedOver as { count?: number } | null | undefined;
      return {
        headline: tr("{iterationName} was completed", {
          iterationName: str(d.iterationName) ?? tr("A sprint"),
        }),
        body:
          [
            str(d.projectName) ?? str(d.teamName),
            carried?.count
              ? tr(
                  {
                    one: "{count} unfinished carried over",
                    other: "{count} unfinished carried over",
                  },
                  { count: carried.count },
                )
              : null,
          ]
            .filter(Boolean)
            .join(" · ") || null,
      };
    }
    case "code_write_failed": {
      const repository = str(d.repository) ?? tr("a repository");
      const summary = str(d.summary);
      return {
        headline: summary
          ? tr("{summary} in {repository} failed", {
              summary: writeText(d, summary),
              repository,
            })
          : tr("A change in {repository} failed", { repository }),
        body: stored(d.message),
      };
    }
    case "page_review_requested":
      return {
        headline: tr("{actor} asked you to review a change to {page}", {
          actor,
          page,
        }),
        body: str(d.pullRequestTitle),
      };
    case "page_approval_invalidated":
      return {
        headline: tr("Your approval of a change to {page} needs review again", {
          page,
        }),
        body: str(d.pullRequestTitle)
          ? tr("{actor} changed {pullRequestTitle} after you approved it.", {
              actor,
              pullRequestTitle: quote(str(d.pullRequestTitle)),
            })
          : tr("{actor} changed it after you approved it.", { actor }),
      };
    case "page_mentioned":
      return {
        headline: tr("{actor} mentioned you on {page}", { actor, page }),
        body: excerpt,
      };
    case "page_blocking_thread":
      return {
        headline: d.marked
          ? tr("{actor} marked a discussion on {page} as blocking", {
              actor,
              page,
            })
          : tr("{actor} opened a blocking discussion on {page}", {
              actor,
              page,
            }),
        body: excerpt,
      };
    case "page_thread_reply":
      return {
        headline: tr("{actor} replied on {page}", { actor, page }),
        body: excerpt,
      };
    case "agent_approval_requested": {
      const question = str(d.question);
      return {
        headline: question
          ? tr("{agentName} asks: {question}", { agentName, question })
          : tr("{agentName} asks for a decision", { agentName }),
        body: titled(d.sessionTitle),
      };
    }
    case "agent_session_waiting":
      return {
        headline: tr("{agentName} waits for your next message", { agentName }),
        body: titled(d.sessionTitle),
      };
    case "responsibility_failed": {
      const title = str(d.responsibilityTitle);
      return {
        headline: title
          ? tr("{agentName} did not run {title}", {
              agentName,
              title: quote(title),
            })
          : tr("{agentName} did not run a responsibility", { agentName }),
        body: stored(d.reason),
      };
    }
    case "dispatch_held":
      return {
        headline: tr("Dispatching {item} is on hold", { item }),
        body: stored(d.reason),
      };
    case "agent_session_finished": {
      const title = titled(d.sessionTitle) ?? tr("a session");
      return {
        headline:
          d.status === "failed"
            ? tr("{agentName} failed: {title}", { agentName, title })
            : tr("{agentName} finished: {title}", { agentName, title }),
        body: stored(d.error) ?? str(d.summary),
      };
    }
    case "channel_mentioned":
      return {
        headline: channel
          ? tr("{actor} mentioned you in #{channel}", { actor, channel })
          : tr("{actor} mentioned you in a direct message", { actor }),
        body: excerpt,
      };
    // Digested per conversation: `count` messages since the person last
    // read it, the latest by `actor`.
    case "direct_message":
      return {
        headline:
          count > 1
            ? tr("{count} new messages, the latest from {actor}", {
                count,
                actor,
              })
            : tr("{actor} sent you a message", { actor }),
        body: excerpt,
      };
    case "channel_thread_reply":
      return {
        headline:
          count > 1
            ? channel
              ? tr(
                  "{count} new replies to a thread in #{channel}, the latest from {actor}",
                  { count, channel, actor },
                )
              : tr(
                  "{count} new replies to a thread in a direct message, the latest from {actor}",
                  { count, actor },
                )
            : channel
              ? tr("{actor} replied to a thread in #{channel}", {
                  actor,
                  channel,
                })
              : tr("{actor} replied to a thread in a direct message", {
                  actor,
                }),
        body: excerpt,
      };
    case "channel_message":
      return {
        headline: channel
          ? tr("{actor} posted in #{channel}", { actor, channel })
          : tr("{actor} posted in a direct message", { actor }),
        body: excerpt,
      };
    case "organization_deletion_scheduled": {
      const day = deletionDay(d);
      return {
        headline: day
          ? tr("{actor} scheduled {organizationName} for deletion on {day}", {
              actor,
              organizationName,
              day,
            })
          : tr("{actor} scheduled {organizationName} for deletion", {
              actor,
              organizationName,
            }),
        body: tr(
          "Its projects, work items, specifications, discussions and files will then be permanently deleted. It is locked until then; an owner can cancel.",
        ),
      };
    }
    case "organization_deletion_cancelled":
      return {
        headline: tr("{actor} cancelled the deletion of {organizationName}", {
          actor,
          organizationName,
        }),
        body: tr("Nothing was deleted."),
      };
  }
  return { headline: kindLabel(n.kind), body: null };
}

// Where a notification leads. Item links use the project-agnostic route.
export function notificationHref(
  orgSlug: string,
  n: NotificationView & { teamId?: string | null },
) {
  const d = n.detail;
  // Its Retry is on the project's queue; a responsibility is on its agent.
  if (n.kind === "dispatch_held" && str(d.projectKey))
    return paths.factoryQueue(orgSlug, str(d.projectKey)!);
  if (n.kind === "responsibility_failed" && str(d.agentId))
    return paths.factoryAgent(orgSlug, str(d.agentId)!, "responsibilities");
  const session = str(d.sessionId);
  if (session) return paths.factorySession(orgSlug, session);
  const pullRequest = str(d.pullRequestId)
    ? `?pr=${encodeURIComponent(str(d.pullRequestId)!)}`
    : "";
  const discussion = str(d.threadId)
    ? `?thread=${encodeURIComponent(str(d.threadId)!)}`
    : "";
  const key = str(d.itemKey);
  if (key)
    return `${paths.itemByKey(orgSlug, key)}${pullRequest || discussion}`;
  const spaceSlug = str(d.spaceSlug);
  const pageId = str(d.pageId);
  if (spaceSlug && pageId) {
    const query = discussion || pullRequest;
    return `${paths.spacePage(orgSlug, spaceSlug, pageId)}${query}`;
  }
  const channelId = str(d.channelId);
  if (channelId) {
    const thread = str(d.threadRootId);
    const message = str(d.messageId);
    const query = thread
      ? `?thread=${encodeURIComponent(thread)}${message ? `&message=${encodeURIComponent(message)}` : ""}`
      : message
        ? `?message=${encodeURIComponent(message)}`
        : "";
    return `${paths.channel(orgSlug, channelId)}${query}`;
  }
  const projectKey = str(d.projectKey);
  const iterationId = str(d.iterationId);
  if (projectKey && iterationId)
    return paths.iteration(orgSlug, projectKey, iterationId);
  return paths.inbox(orgSlug, "updates");
}
