import { createContext, useContext, useMemo, type ReactNode } from "react";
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

type Badges = ReadonlyMap<string, NavBadge>;
const NavBadgesContext = createContext<Badges>(new Map());

// Reads every section's badge once for the whole shell: the sidebar (full,
// compact or in the phone drawer), the phone's menu button and the desktop
// dock all show the same counts.
export function NavBadgesProvider({ children }: { children: ReactNode }) {
  const read: (NavBadge | null)[] = [];
  // `navSections` is a module constant, so these hooks run in the same order
  // on every render.
  for (const section of navSections)
    read.push(section.useBadge ? section.useBadge() : null);
  const key = read
    .map((b) =>
      b
        ? `${b.count}:${b.tone}:${b.dock ? 1 : 0}:${b.label}:${b.dot ?? ""}`
        : "",
    )
    .join("|");
  const badges = useMemo<Badges>(() => {
    const map = new Map<string, NavBadge>();
    navSections.forEach((section, index) => {
      const badge = read[index];
      if (badge && (badge.count > 0 || badge.dot)) map.set(section.id, badge);
    });
    return map;
    // The key captures every badge's content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // What waits on me in this organization (the Inbox's Waiting on you, mentions and
  // direct messages), one source of the desktop badge: the dock shows the
  // numbers the sidebar shows (the bridge sums sources and alone calls
  // `setBadge`; it leaves this organization's notifications out).
  const { organization } = useWorkspace();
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
        ? `New in your inbox: ${next} ${inbox.label}`
        : null,
    { settleMs: 5000 },
  );
  return <NavBadgesContext value={badges}>{children}</NavBadgesContext>;
}

export function useNavBadges() {
  return useContext(NavBadgesContext);
}
