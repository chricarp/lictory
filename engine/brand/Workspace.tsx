import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  AuthTerminalOperateScope,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { CheckIcon, ChevronDownIcon, InfoIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "./components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "./components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./components/ui/menu";
import { useSidebarMobile } from "./components/ui/sidebar";
import { T3Wordmark } from "./components/T3Wordmark";
import { useQuietThreadShells } from "./state/entities";
import { usePrimaryEnvironment } from "./state/environments";
import { primaryServerConfigAtom } from "./state/server";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { useRightPanelStore } from "./rightPanelStore";
import {
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "./state/session";
import { workspaceBase } from "./workspaceBase";

export const inTask = window.self !== window.top;

// Read the original credits outside the copy transform.
function Notices() {
  const [notices, setNotices] = useState("Loading notices…");
  async function load(open: boolean) {
    if (!open) return;
    const response = await fetch(
      import.meta.env.BASE_URL + "notices.txt",
    ).catch(() => null);
    setNotices(
      response?.ok
        ? await response.text()
        : "Could not load notices. Close and reopen to try again.",
    );
  }
  return (
    <Dialog onOpenChange={load}>
      <DialogTrigger
        render={
          <Button
            variant="ghost-muted"
            size={inTask ? "icon-sm" : "sm"}
            aria-label="Notices"
            title="Notices"
          />
        }
      >
        <InfoIcon className="size-4" />
        {inTask ? null : "Notices"}
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Notices</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <pre className="text-xs break-words whitespace-pre-wrap">
            {notices}
          </pre>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

type Thread = ReturnType<typeof useQuietThreadShells>[number];
const parent = (thread: Thread) =>
  thread.lineage.parentThreadId ?? thread.delegatedFrom?.threadId;
function taskThreads(threads: readonly Thread[]) {
  return threads
    .filter((thread) => !thread.archivedAt && !thread.deletedAt)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function leadThread(threads: readonly Thread[]) {
  return taskThreads(threads).find((thread) => !parent(thread));
}

// Lictory tells its agents more than people wrote, in tags of its own. The agent reads all of it.
export function ownWords<T extends { text: string }>(message: T): T {
  if (!/^<(lictory|answers|messages)>/.test(message.text)) return message;
  const text = message.text
    .replace(/<lictory>[^]*?<\/lictory>/g, "")
    .replace(/<\/?(?:answers|messages)>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { ...message, text: text || "Continue." };
}

function useAgents() {
  const threads = taskThreads(useQuietThreadShells());
  const instances = useAtomValue(primaryServerConfigAtom)?.settings
    .providerInstances;
  const lead = threads.find((thread) => !parent(thread));
  const rows: {
    thread: Thread;
    depth: number;
    name: string;
    title: string;
    lead: boolean;
  }[] = [];
  if (!lead) return rows;
  // A local delegation can be a new root. Only nested delegations name their parent.
  const children = new Map<string, Thread[]>();
  for (const thread of threads) {
    if (thread === lead) continue;
    const id = parent(thread) ?? lead.id;
    const siblings = children.get(id) ?? [];
    siblings.push(thread);
    children.set(id, siblings);
  }
  function visit(thread: Thread, depth: number) {
    const known = instances?.[thread.providerInstanceId]?.displayName;
    const name =
      thread === lead
        ? known || "Lead agent"
        : thread.source.creationSource === "provider"
          ? "Subagent"
          : known || "Crew member";
    rows.push({
      thread,
      depth,
      name,
      title: thread.title,
      lead: thread === lead,
    });
    for (const child of children.get(thread.id) ?? []) visit(child, depth + 1);
  }
  visit(lead, 0);
  return rows;
}

function AgentTile({
  name,
  lead = false,
}: {
  name: string;
  lead?: boolean | undefined;
}) {
  return (
    <span aria-hidden className="agent-tile" data-lead={lead}>
      {Array.from(name)[0]?.toUpperCase()}
    </span>
  );
}

function AgentLabel({ row }: { row: ReturnType<typeof useAgents>[number] }) {
  return (
    <div
      className="flex min-w-0 items-center gap-2"
      style={{ paddingInlineStart: Math.min(row.depth, 4) * 16 }}
    >
      <AgentTile name={row.name} lead={row.lead} />
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{row.name}</div>
        <div className="truncate text-xs text-muted-foreground">
          {row.title}
        </div>
      </div>
    </div>
  );
}

export function TaskSidebar() {
  const agents = useAgents();
  const { threadId } = useParams({ strict: false });
  const { setOpenMobile } = useSidebarMobile();
  return (
    <>
      <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center pl-[var(--workspace-titlebar-content-left)]">
        <T3Wordmark aria-label="Lictory" className="h-5 w-auto" />
      </div>
      <h2 className="px-4 pt-5 pb-2 text-xs font-semibold text-muted-foreground">
        Task agents
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        {agents.map((row) => (
          <Link
            key={row.thread.id}
            to="/$environmentId/$threadId"
            params={{
              environmentId: row.thread.environmentId,
              threadId: row.thread.id,
            }}
            aria-current={row.thread.id === threadId ? "page" : undefined}
            onClick={() => setOpenMobile(false)}
            title={row.title}
            className="hover:bg-sidebar-row-hover aria-[current=page]:bg-sidebar-row-selected mb-1 block rounded-xl p-2 aria-[current=page]:ring-1 aria-[current=page]:ring-border"
          >
            <AgentLabel row={row} />
          </Link>
        ))}
      </div>
      <div className="p-2">
        <Notices />
      </div>
    </>
  );
}

export function TaskHeader({
  threadId,
  title,
  showSubagents,
}: {
  threadId: string;
  title: string;
  showSubagents: (() => void) | null;
}) {
  const agents = useAgents();
  const navigate = useNavigate();
  const current = agents.find((row) => row.thread.id === threadId);
  if (!inTask)
    return (
      <h1 className="min-w-0 truncate pr-28 text-sm font-semibold">{title}</h1>
    );
  return (
    <div className="flex min-w-0 items-center gap-1">
      {agents.length > 1 || showSubagents ? (
        <Menu>
          <MenuTrigger
            render={
              <Button variant="ghost" size="sm" aria-label="Switch agent" />
            }
          >
            <AgentTile name={current?.name ?? "Agents"} lead={current?.lead} />
            <span className="max-w-[35vw] truncate">
              {current?.name === "Subagent"
                ? title
                : (current?.name ?? "Agents")}
            </span>
            <ChevronDownIcon className="size-3" />
          </MenuTrigger>
          <MenuPopup align="start">
            {agents.map((row) => (
              <MenuItem
                key={row.thread.id}
                onClick={() =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: {
                      environmentId: row.thread.environmentId,
                      threadId: row.thread.id,
                    },
                  })
                }
              >
                <div className="w-60">
                  <AgentLabel row={row} />
                </div>
                {row === current ? <CheckIcon className="size-4" /> : null}
              </MenuItem>
            ))}
            {showSubagents ? (
              <MenuItem onClick={showSubagents}>
                View subagent activity
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      ) : (
        <span className="flex items-center gap-2 text-sm font-semibold">
          <AgentTile name={agents[0]?.name ?? "Agent"} lead />
          {agents[0]?.name ?? "Agent"}
        </span>
      )}
      <Notices />
    </div>
  );
}

// Open once per agent. A person can close the panel or keep another file open while switching.
const visited = new Set<string>();
export function useTaskPanel(ref: ScopedThreadRef | null) {
  useLayoutEffect(() => {
    if (!inTask || !ref || visited.has(ref.threadId)) return;
    // There it covers the conversation.
    if (window.matchMedia("(max-width: 759px)").matches) return;
    visited.add(ref.threadId);
    useRightPanelStore.getState().open(ref, "diff");
  }, [ref]);
}

function ConnectionCheck({ onClosed }: { onClosed: () => void }) {
  const environment = usePrimaryEnvironment();
  const phase = environment?.connection.phase;
  const environmentId = environment?.environmentId ?? null;
  const mayUseTerminal = useEnvironmentScope(
    environmentId,
    AuthTerminalOperateScope,
  );
  const terminalDenied = useEnvironmentScopeDenied(
    environmentId,
    AuthTerminalOperateScope,
  );
  const hadTerminal = useRef(false);
  useEffect(() => {
    if (mayUseTerminal) hadTerminal.current = true;
    // Closes every terminal that is still on the page. Drafts are kept and come back.
    else if (hadTerminal.current && terminalDenied) {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && /terminal|right-panel/.test(key))
          localStorage.removeItem(key);
      }
      window.location.reload();
    }
  }, [mayUseTerminal, terminalDenied]);
  useEffect(() => {
    // A page from before a restart names an engine that is gone.
    const named = window.location.pathname
      .slice(workspaceBase.length)
      .split("/")[1];
    if (environmentId && named && decodeURIComponent(named) !== environmentId)
      window.location.replace(workspaceBase + "/");
  }, [environmentId]);
  useEffect(() => {
    if (!phase || !["reconnecting", "offline", "error"].includes(phase)) return;
    // The proxy also closes sockets during a tunnel outage. Only a refused person is final.
    const controller = new AbortController();
    const { signal } = controller;
    async function check() {
      const response = await fetch(
        workspaceBase + "/.well-known/t3/environment",
        {
          cache: "no-store",
          signal,
        },
      ).catch(() => null);
      const found = response?.ok
        ? ((await response.json().catch(() => null)) as {
            environmentId?: string;
          } | null)
        : null;
      if (signal.aborted) return;
      if (response && [401, 403, 404].includes(response.status)) onClosed();
      else if (
        found?.environmentId &&
        environmentId &&
        found.environmentId !== environmentId
      )
        window.location.replace(workspaceBase + "/");
      else timer = window.setTimeout(check, 5000);
    }
    let timer: number | undefined;
    void check();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [phase, environmentId, onClosed]);
  return null;
}

export function Workspace({ children }: { children: ReactNode }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!closed) return;
    // Drop the connection supervisor after the last live view has unmounted.
    appAtomRegistry.dispose();
    localStorage.clear();
    sessionStorage.clear();
  }, [closed]);
  if (closed)
    return (
      <main className="grid h-dvh place-items-center bg-background text-sm text-muted-foreground">
        <p role="status">This task's workspace has closed.</p>
      </main>
    );
  return (
    <>
      <ConnectionCheck onClosed={() => setClosed(true)} />
      {children}
    </>
  );
}
