import { Link } from "@lictory/platform/lib/navigation";
import { useRouter, useSearchParams } from "@lictory/platform/lib/navigation";
import { useState, useSyncExternalStore } from "react";
import { Tabs, TabsPanel } from "@ui-sdk/react/tabs";
import { Inbox as InboxIcon, Settings2 } from "lucide-react";
import { useUnreadNotifications } from "@lictory/platform/components/notifications/client";
import { NotificationFeed } from "@lictory/platform/components/notifications/notifications";
import { paths } from "@lictory/core/lib/paths";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  PageHeader,
  PageTabs,
} from "@lictory/platform/components/shell/page-header";
import {
  AttentionList,
  useWaitingOnYou,
} from "@lictory/platform/components/workspace/inbox";
import { tr } from "@lictory/core/i18n/text";

// The Inbox page, apart from the queue it shows: Home and the sidebar read the
// queue on every page, the notification feed only here.
type InboxView = "updates" | "waiting";

// Phones (under Tailwind's `sm`): the header keeps the title and the tabs
// take a row of their own, as on Code and the Factory. One tab list, placed
// by width.
const phoneQuery = "(max-width: 639px)";
function usePhone() {
  return useSyncExternalStore(
    (change) => {
      const query = window.matchMedia(phoneQuery);
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
    () => window.matchMedia(phoneQuery).matches,
    () => false,
  );
}

// One place for everything addressed to me. "Waiting on you" is current work derived
// from live state; "Updates" is the notification history (events, with read
// state). They answer different questions ("what is waiting on me?" vs
// "what happened?") but people look for both in the same place. The Inbox
// opens on Waiting on you when something waits on me, else on Updates; `?view=`
// names one, and choosing a tab writes it.
export function Inbox() {
  const { organization } = useWorkspace();
  const router = useRouter();
  const searchParams = useSearchParams();
  const phone = usePhone();
  const waiting = useWaitingOnYou();
  // Once Waiting on you has opened by default it stays, even when its last entry
  // resolves while I look at it.
  const [waitingOpened, setWaitingOpened] = useState(false);
  if (waiting.length > 0 && !waitingOpened) setWaitingOpened(true);
  const asked = searchParams.get("view");
  const view: InboxView =
    asked === "waiting" || asked === "updates"
      ? asked
      : waitingOpened
        ? "waiting"
        : "updates";
  const unread = useUnreadNotifications(organization.id)[organization.id] ?? 0;
  const tabs: { value: InboxView; label: string; count: number }[] = [
    { value: "waiting", label: tr("Waiting on you"), count: waiting.length },
    { value: "updates", label: tr("Updates"), count: unread },
  ];
  const tabBar = <PageTabs label={tr("Inbox view")} tabs={tabs} />;
  return (
    <Tabs
      value={view}
      onValueChange={(next) => {
        if (next === null || next === view) return;
        router.replace(paths.inbox(organization.slug, next));
      }}
      className="flex h-full flex-col"
    >
      <PageHeader
        title={tr("Inbox")}
        icon={<InboxIcon />}
        tabs={phone ? undefined : tabBar}
        actions={
          <>
            {/* On phones the bar keeps its room for the title; the Updates
                toolbar links the settings there. */}
            <Link
              href={paths.notificationSettings(organization.slug)}
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground focus-ring outline-none hover:bg-muted hover:text-foreground max-sm:hidden"
            >
              <Settings2 className="size-3.5" aria-hidden />
              {tr("Notification settings")}
            </Link>
          </>
        }
      />
      {phone && (
        <div className="flex h-10 shrink-0 items-center border-b px-2">
          {tabBar}
        </div>
      )}
      <TabsPanel value="waiting" className="min-h-0 flex-1">
        <AttentionList rows={waiting} />
      </TabsPanel>
      <TabsPanel value="updates" className="min-h-0 flex-1">
        <NotificationFeed />
      </TabsPanel>
    </Tabs>
  );
}
