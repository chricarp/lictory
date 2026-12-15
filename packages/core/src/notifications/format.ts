import { paths } from "@lictory/core/lib/paths";
import { sessionTitle } from "@lictory/core/factory/entities";
import {
  notificationKinds,
  type NotificationKind,
} from "@lictory/core/notifications/catalog";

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

// "in #payments", or "in a direct message".
function channelPlace(d: Record<string, unknown>) {
  const name = str(d.channelName);
  return d.channelKind === "direct" || !name
    ? "in a direct message"
    : `in #${name}`;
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
  const item = str(d.itemKey) ?? "an item";
  const page = str(d.pageTitle) ? quote(str(d.pageTitle)) : "a page";
  const excerpt = str(d.excerpt);
  const count = typeof d.count === "number" ? d.count : 1;
  const responsibility = str(d.responsibility);
  const suggestion = str(d.suggestionTitle)
    ? quote(str(d.suggestionTitle))
    : "a suggestion";
  switch (n.kind as NotificationKind) {
    case "review_requested":
      return {
        headline: `${actor} requested ${responsibility ? `${responsibility} ` : ""}review of ${item}`,
        body: d.revision
          ? `Revision ${num(d.revision)}${d.required ? " · required" : ""}`
          : null,
      };
    case "review_cancelled":
      return {
        headline: `${actor} cancelled the ${responsibility ? `${responsibility} ` : ""}review of ${item}`,
        body: null,
      };
    case "review_decided": {
      const verb =
        d.decision === "approved"
          ? "approved"
          : d.decision === "changes_requested"
            ? "requested changes on"
            : "revoked approval of";
      return {
        headline: `${actor} ${verb} ${item}`,
        body: responsibility
          ? `${responsibility} review · revision ${num(d.revision)}`
          : null,
      };
    }
    case "approval_invalidated":
      return {
        headline: `Your approval of ${item} needs review again`,
        body: str(d.pullRequestTitle)
          ? `${actor} changed the proposed change ${quote(str(d.pullRequestTitle))}.`
          : `${actor} revised the specification to revision ${num(d.revision)}.`,
      };
    case "specification_revised":
      return {
        headline: `${actor} revised ${item} (revision ${num(d.revision)})`,
        body: str(d.summary),
      };
    case "item_ready":
      return {
        headline: `${item} is ready`,
        body: "All readiness checks pass.",
      };
    case "item_unready":
      return {
        headline: `${item} is no longer ready`,
        body: "A readiness check failed again.",
      };
    case "mentioned":
      return { headline: `${actor} mentioned you on ${item}`, body: excerpt };
    case "blocking_thread":
      return {
        headline: d.marked
          ? `${actor} marked a discussion on ${item} as blocking`
          : `${actor} opened a blocking discussion on ${item}`,
        body: excerpt,
      };
    case "thread_opened":
      return {
        headline: `${actor} started a discussion on ${item}`,
        body: excerpt,
      };
    case "thread_reply":
      return { headline: `${actor} replied on ${item}`, body: excerpt };
    case "thread_resolved":
      return {
        headline: `${actor} ${d.resolved ? "resolved" : "reopened"} a discussion on ${item}`,
        body: null,
      };
    case "pull_request_review_requested":
      return {
        headline: `${actor} requested ${responsibility ?? ""} review of the proposed change ${quote(str(d.pullRequestTitle) ?? "Proposed change")} on ${item}`,
        body: null,
      };
    case "pull_request_decided":
      return {
        headline: `${actor} ${d.decision === "approve" ? "approved" : d.decision === "revoke" ? "revoked their review of" : "requested changes on"} the proposed change ${quote(str(d.pullRequestTitle) ?? "Proposed change")} on ${item}`,
        body: responsibility,
      };
    case "pull_request_mergeable":
      return {
        headline: `The proposed change ${quote(str(d.pullRequestTitle) ?? "Proposed change")} on ${item} is ready to apply`,
        body: null,
      };
    case "pull_request_merged":
      return {
        headline: `${actor} applied the proposed change ${quote(str(d.pullRequestTitle) ?? "Proposed change")} on ${item}`,
        body:
          str(d.target) === "main"
            ? "Applied to the specification"
            : str(d.target)
              ? `Applied to ${str(d.target)}`
              : null,
      };
    case "suggestion_review_requested":
      return {
        headline: `${actor} asked you to review ${suggestion} on ${item}`,
        body: null,
      };
    case "suggestion_decided":
      return {
        headline: `${actor} ${d.decision === "approved" ? "approved" : "requested changes on"} ${suggestion} on ${item}`,
        body: d.version ? `Version ${num(d.version)}` : null,
      };
    case "suggestion_updated":
      return {
        headline: `${actor} updated ${suggestion} on ${item}`,
        body: `Version ${num(d.version)} needs your review.`,
      };
    case "suggestion_merged":
      return {
        headline: `${actor} ${d.merged ? "accepted" : "rejected"} ${suggestion} on ${item}`,
        body: null,
      };
    case "assigned":
      return { headline: `${actor} assigned ${item} to you`, body: null };
    case "status_changed":
      return {
        headline: `${actor} moved ${item} to ${str(d.to) ?? "a new status"}`,
        body: str(d.from) ? `From ${str(d.from)}` : null,
      };
    case "item_archived":
      return {
        headline: `${actor} ${d.archived ? "archived" : "restored"} ${item}`,
        body: null,
      };
    case "relation_blocked":
      return {
        headline: `${item} is now blocked by ${str(d.blockerKey) ?? "another item"}`,
        body: null,
      };
    case "iteration_started":
      return {
        headline: `${str(d.iterationName) ?? "An iteration"} started`,
        body: str(d.projectName) ?? str(d.teamName),
      };
    case "iteration_completed": {
      const carried = d.carriedOver as { count?: number } | null | undefined;
      return {
        headline: `${str(d.iterationName) ?? "An iteration"} was completed`,
        body:
          [
            str(d.projectName) ?? str(d.teamName),
            carried?.count ? `${carried.count} unfinished carried over` : null,
          ]
            .filter(Boolean)
            .join(" · ") || null,
      };
    }
    case "code_write_failed":
      return {
        headline: `${str(d.summary) ?? "A change"} in ${str(d.repository) ?? "a repository"} failed`,
        body: str(d.message),
      };
    case "page_review_requested":
      return {
        headline: `${actor} asked you to review a change to ${page}`,
        body: str(d.pullRequestTitle),
      };
    case "page_approval_invalidated":
      return {
        headline: `Your approval of a change to ${page} needs review again`,
        body: str(d.pullRequestTitle)
          ? `${actor} changed ${quote(str(d.pullRequestTitle))} after you approved it.`
          : `${actor} changed it after you approved it.`,
      };
    case "page_mentioned":
      return { headline: `${actor} mentioned you on ${page}`, body: excerpt };
    case "page_blocking_thread":
      return {
        headline: d.marked
          ? `${actor} marked a discussion on ${page} as blocking`
          : `${actor} opened a blocking discussion on ${page}`,
        body: excerpt,
      };
    case "page_thread_reply":
      return { headline: `${actor} replied on ${page}`, body: excerpt };
    case "agent_approval_requested":
      return {
        headline: `${str(d.agentName) ?? "An agent"} asks: ${str(d.question) ?? "a decision"}`,
        body: titled(d.sessionTitle),
      };
    case "agent_session_waiting":
      return {
        headline: `${str(d.agentName) ?? "An agent"} waits for your next message`,
        body: titled(d.sessionTitle),
      };
    case "responsibility_failed":
      return {
        headline: `${str(d.agentName) ?? "An agent"} did not run ${quote(str(d.responsibilityTitle) ?? "a responsibility")}`,
        body: str(d.reason),
      };
    case "dispatch_held":
      return {
        headline: `Dispatching ${item} is on hold`,
        body: str(d.reason),
      };
    case "agent_session_finished": {
      // Finished with no repository after changing files: the work was not
      // kept, which is the news, not the agent's own summary.
      const discarded =
        typeof d.discardedFiles === "number" && d.discardedFiles > 0
          ? d.discardedFiles
          : 0;
      return {
        headline: `${str(d.agentName) ?? "An agent"} ${d.status === "failed" ? "failed" : discarded ? "finished, work not kept" : "finished"}: ${titled(d.sessionTitle) ?? "a session"}`,
        body:
          str(d.error) ??
          (discarded
            ? `${discarded === 1 ? "The file it changed was" : `The ${discarded} files it changed were`} discarded: no repository is linked to the session.`
            : str(d.summary)),
      };
    }
    case "channel_mentioned":
      return {
        headline: `${actor} mentioned you ${channelPlace(d)}`,
        body: excerpt,
      };
    // Digested per conversation: `count` messages since the person last
    // read it, the latest by `actor`.
    case "direct_message":
      return {
        headline:
          count > 1
            ? `${count} new messages, the latest from ${actor}`
            : `${actor} sent you a message`,
        body: excerpt,
      };
    case "channel_thread_reply":
      return {
        headline:
          count > 1
            ? `${count} new replies to a thread ${channelPlace(d)}, the latest from ${actor}`
            : `${actor} replied to a thread ${channelPlace(d)}`,
        body: excerpt,
      };
    case "channel_message":
      return {
        headline: `${actor} posted ${channelPlace(d)}`,
        body: excerpt,
      };
    case "organization_deletion_scheduled":
      return {
        headline: `${actor} scheduled ${str(d.organizationName) ?? "the organization"} for deletion${str(d.deleteDay) ? ` on ${str(d.deleteDay)}` : ""}`,
        body: "Its projects, work items, specifications, discussions and files will then be permanently deleted. It is locked until then; an owner can cancel.",
      };
    case "organization_deletion_cancelled":
      return {
        headline: `${actor} cancelled the deletion of ${str(d.organizationName) ?? "the organization"}`,
        body: "Nothing was deleted.",
      };
  }
  return {
    headline:
      (notificationKinds as Record<string, { label: string }>)[n.kind]?.label ??
      "Notification",
    body: null,
  };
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
  const key = str(d.itemKey);
  if (key)
    return `${paths.itemByKey(orgSlug, key)}${str(d.pullRequestId) ? `?pr=${encodeURIComponent(str(d.pullRequestId)!)}` : ""}`;
  const spaceSlug = str(d.spaceSlug);
  const pageId = str(d.pageId);
  if (spaceSlug && pageId) {
    const query = str(d.threadId)
      ? `?thread=${encodeURIComponent(str(d.threadId)!)}`
      : str(d.pullRequestId)
        ? `?pr=${encodeURIComponent(str(d.pullRequestId)!)}`
        : "";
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
