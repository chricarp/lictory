import { useEffect } from "react";
import { Inbox } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { IntelligenceMark } from "@lictory/ui/intelligence-mark";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { announceNotificationChange } from "@lictory/platform/components/notifications/client";
import { useUnread } from "@lictory/platform/components/shell/unread";
import { useWaitingOnYou } from "@lictory/platform/components/workspace/inbox";
import {
  SidebarLink,
  useNavActive,
} from "@lictory/platform/components/shell/sidebar-parts";
import type {
  NavBadge,
  NavSection,
  NavSectionProps,
} from "@lictory/platform/components/shell/nav-registry";
import { msg, tr } from "@lictory/core/i18n/text";

// The Inbox's badge counts what waits on me (Waiting on you: the same queue as
// Home's "Waiting on you"), strongly; unread updates are news, not asks, and
// show as a quiet dot beside it.
function useInboxBadge(): NavBadge | null {
  const { organization } = useWorkspace();
  const unread = useUnread()[organization.id] ?? 0;
  const todo = useWaitingOnYou().length;
  // What I finish is read in Updates too (`requestOver`), and nobody notifies
  // me of my own decision.
  useEffect(announceNotificationChange, [todo]);
  if (todo === 0 && unread === 0) return null;
  return {
    count: todo,
    label: tr("to do"),
    // Unread updates alone wait on nobody (the phone's menu button marks
    // strong badges only).
    tone: todo > 0 ? "strong" : "quiet",
    // What waits on me is what the desktop app's badge counts.
    dock: true,
    ...(unread > 0 ? { dot: tr("unread updates") } : {}),
  };
}

// What is addressed to me.
function InboxSection({ badge }: NavSectionProps) {
  const { organization } = useWorkspace();
  const active = useNavActive();
  const org = organization.slug;
  return (
    <SidebarLink
      href={paths.inbox(org)}
      active={active(paths.inbox(org))}
      icon={<Inbox />}
      badge={badge}
    >
      {tr("Inbox")}
    </SidebarLink>
  );
}

// My assistant.
function LittoSection() {
  const { organization } = useWorkspace();
  const active = useNavActive();
  const href = paths.intelligence(organization.slug);
  return (
    <SidebarLink
      href={href}
      active={active(href)}
      icon={<IntelligenceMark className="size-4" />}
    >
      {tr("Litto")}
    </SidebarLink>
  );
}

export const inboxSection: NavSection = {
  id: "inbox",
  label: msg("Inbox"),
  icon: Inbox,
  href: paths.inbox,
  useBadge: useInboxBadge,
  follows: true,
  Section: InboxSection,
};

export const littoSection: NavSection = {
  id: "litto",
  label: msg("Litto"),
  icon: IntelligenceMark,
  href: paths.intelligence,
  part: "work",
  follows: true,
  Section: LittoSection,
};
