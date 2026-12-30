import { createContext, useContext, useState, type ReactNode } from "react";
import type { OrganizationParts } from "@lictory/core/contracts/parts";
import {
  navSections,
  type NavBadge,
} from "@lictory/platform/components/shell/nav-registry";
import {
  useDesktopBadgeSource,
  useDesktopOpenOrganization,
} from "@lictory/platform/lib/desktop-bridge";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useAnnounceChange } from "@lictory/platform/components/shell/announcer";
import { tr } from "@lictory/core/i18n/text";

type Badges = ReadonlyMap<string, NavBadge>;
const NavBadgesContext = createContext<Badges>(new Map());

function badgeMap(read: (NavBadge | null)[], parts: OrganizationParts): Badges {
  const map = new Map<string, NavBadge>();
  navSections.forEach((section, index) => {
    const badge = read[index];
    if (section.part && !parts[section.part]) return;
    if (badge && (badge.count > 0 || badge.dot)) map.set(section.id, badge);
  });
  return map;
}

// Reads every section's badge once for the whole shell: the sidebar (full,
// compact or in the phone drawer), the phone's menu button and the desktop
// dock all show the same counts.
export function NavBadgesProvider({ children }: { children: ReactNode }) {
  const { organization } = useWorkspace();
  const { parts } = organization;
  const read: (NavBadge | null)[] = [];
  // `navSections` is a module constant, so these hooks run in the same order
  // on every render.
  for (const section of navSections)
    read.push(section.useBadge ? section.useBadge() : null);
  const key = [
    `${parts.work}:${parts.factory}`,
    ...read.map((b) =>
      b
        ? `${b.count}:${b.tone}:${b.dock ? 1 : 0}:${b.label}:${b.dot ?? ""}`
        : "",
    ),
  ].join("|");
  // One map per content: the key captures every badge's content.
  const [shown, setShown] = useState(() => ({
    key,
    badges: badgeMap(read, parts),
  }));
  if (shown.key !== key) setShown({ key, badges: badgeMap(read, parts) });
  const { badges } = shown;
  // What waits on me in this organization (the Inbox's Waiting on you, mentions and
  // direct messages), one source of the desktop badge: the dock shows the
  // numbers the sidebar shows (the bridge sums sources and alone calls
  // `setBadge`; it leaves this organization's notifications out).
  let dock = 0;
  for (const badge of badges.values()) if (badge.dock) dock += badge.count;
  useDesktopBadgeSource("sidebar", dock);
  useDesktopOpenOrganization(organization.id);
  // Something new waiting on me in the Inbox is announced wherever I am;
  // fewer (I handled one) is not news.
  const inbox = badges.get("inbox");
  useAnnounceChange(
    "inbox",
    inbox?.count ?? 0,
    (previous, next) =>
      next > previous && inbox
        ? tr("New in your inbox: {count} to do", { count: next })
        : null,
    { settleMs: 5000 },
  );
  return <NavBadgesContext value={badges}>{children}</NavBadgesContext>;
}

export function useNavBadges() {
  return useContext(NavBadgesContext);
}
