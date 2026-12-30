import { useMemo, useState } from "react";
import { CircleStop, Hand, MoreHorizontal, RotateCcw } from "lucide-react";
import {
  sessionTitle,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import { paths } from "@lictory/core/lib/paths";
import { identifier } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@lictory/ui/menu";
import { LoadingState } from "@lictory/ui/spinner";
import { MissingState } from "@lictory/ui/status-page";
import { Link, Redirect, useParams } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { SessionStateChip } from "@lictory/platform/components/shell/session-chip";
import {
  conversationsOf,
  inConversation,
} from "@lictory/platform/components/factory/conversation";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useSessionStateOf } from "@lictory/platform/components/factory/parts";
import {
  ConfirmCancel,
  SessionPanel,
  useSessionControls,
} from "@lictory/platform/components/factory/session-panel";
import {
  useFactory,
  useSession,
} from "@lictory/platform/components/factory/store";
import { tr } from "@lictory/core/i18n/text";

// The page of a session: a piece of work has one page, so a session that
// works on an item opens that item's Activity. Only one that works on
// nothing (or on an item this person cannot see) has a page here.
export function SessionView() {
  const { session: sessionId = "" } = useParams<{ session: string }>();
  const { organization, items, projects, view } = useWorkspace();
  const { session, complete } = useSession(sessionId);
  const back = {
    label: tr("Back to agent activity"),
    href: factoryPaths.sessions(organization.slug),
  };
  const item = items.find((i) => i.id === session?.workItemId);
  const project = projects.find((p) => p.id === item?.projectId);
  if (item && project)
    return (
      <Redirect
        href={paths.item(
          organization.slug,
          project.key,
          identifier(project, item.number),
          new URLSearchParams({ tab: "activity", session: sessionId }),
        )}
      />
    );
  // Its item may still be on its way.
  if (session && !(session.workItemId && view.status === "hydrating"))
    return <SessionPage session={session} back={back} />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title={tr("Session")} back={back} />
      {complete && !session ? (
        <MissingState
          illustration="search"
          headingLevel={2}
          title={tr("This session does not exist")}
          action={
            <Button variant="secondary" render={<Link href={back.href} />}>
              {back.label}
            </Button>
          }
        />
      ) : (
        <LoadingState label={tr("Loading the session")} />
      )}
    </div>
  );
}

function SessionPage({
  session: asked,
  back,
}: {
  session: SessionEntity;
  back: { label: string; href: string };
}) {
  const { sessions, agentById } = useFactory();
  const stateOf = useSessionStateOf();
  const [canceling, setCanceling] = useState(false);
  const conversation = useMemo(() => {
    const known = sessions.filter(
      (s) => s.id !== asked.id && s.workItemId === asked.workItemId,
    );
    return conversationsOf([...known, asked]).find((c) =>
      inConversation(c, asked.id),
    )!;
  }, [sessions, asked]);
  const session = conversation.latest;
  const { interrupt, cancel, retry } = useSessionControls(session);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        back={back}
        title={sessionTitle(session.title)}
        actions={
          <>
            <SessionStateChip
              state={stateOf(session, agentById.get(session.agentId))}
              className="max-sm:hidden"
            />
            {/* Laptops: labelled buttons. Phones: one labelled menu, so
                the title keeps the bar. */}
            {interrupt && (
              <Button
                variant="secondary"
                className="max-md:hidden"
                onClick={() => void interrupt()}
              >
                <Hand className="size-3.5" aria-hidden /> {tr("Interrupt")}
              </Button>
            )}
            {cancel && (
              <Button
                variant="secondary"
                className="max-md:hidden"
                onClick={() => setCanceling(true)}
              >
                <CircleStop className="size-3.5" aria-hidden />{" "}
                {tr(
                  { one: "Stop", other: "Stop all" },
                  { count: session.agentCount },
                )}
              </Button>
            )}
            {(interrupt ?? cancel) && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={tr("Session actions")}
                      className="size-8 md:hidden"
                    />
                  }
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </MenuTrigger>
                <MenuContent align="end" width={200}>
                  {interrupt && (
                    <MenuItem onSelect={() => void interrupt()}>
                      <Hand className="size-3.5 text-muted-foreground" />{" "}
                      {tr("Interrupt")}
                    </MenuItem>
                  )}
                  {cancel && (
                    <MenuItem onSelect={() => setCanceling(true)}>
                      <CircleStop className="size-3.5 text-muted-foreground" />{" "}
                      {tr(
                        { one: "Stop", other: "Stop all" },
                        { count: session.agentCount },
                      )}
                    </MenuItem>
                  )}
                </MenuContent>
              </Menu>
            )}
            {retry && (
              /* On phones an icon, so the session's title keeps the room;
                 the word stays its name. */
              <Button
                className="max-sm:size-8 max-sm:px-0"
                onClick={() => void retry()}
              >
                <RotateCcw className="size-3.5" aria-hidden />{" "}
                <span className="max-sm:sr-only">{tr("Retry")}</span>
              </Button>
            )}
          </>
        }
      />
      {canceling && (
        <ConfirmCancel session={session} onClose={() => setCanceling(false)} />
      )}
      <div className="min-h-0 flex-1">
        <SessionPanel
          key={conversation.id}
          conversation={conversation}
          focus={asked.id}
        />
      </div>
    </div>
  );
}
