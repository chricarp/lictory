import { useEffect, useState } from "react";
import { Laptop, Plus, Server, TriangleAlert, Wrench } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { machine } from "@lictory/core/contracts/state-machines";
import {
  runnerOnline,
  takesSlot,
  type RunnerEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import { harnessLabels, type HarnessId } from "@lictory/core/factory/protocol";
import type { ModelConnectionView } from "@lictory/core/gateway/connections";
import { paths } from "@lictory/core/lib/paths";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { LoadingState } from "@lictory/ui/spinner";
import { MissingState } from "@lictory/ui/status-page";
import { StatusChip, StatusDot } from "@lictory/ui/status-chip";
import {
  Link,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { osLabel } from "@lictory/platform/components/factory/labels";
import {
  FactoryPage,
  SessionRow,
} from "@lictory/platform/components/factory/parts";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { HostedRunnerPanel } from "@lictory/platform/components/factory/agent-workplace";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { useFactory } from "@lictory/platform/components/factory/store";
import { useSettingsQuery } from "@lictory/platform/components/settings/factory-fields";
import { CodingTools } from "./coding-tools";
import { ConnectMachine } from "@lictory/platform/components/factory/machine-connect";

type Machine = RunnerEntity & { machine: NonNullable<RunnerEntity["machine"]> };
const toolName = (id: string) => harnessLabels[id as HarnessId] ?? id;
const size = (mb: number) =>
  mb < 1024 ? `${mb} MB` : `${+(mb / 1024).toFixed(1)} GB`;
const inUse = (s: SessionEntity) =>
  takesSlot(s.status) || s.status === "waiting";
const room = (used: number, total: number) =>
  `${Math.max(0, total - used)} of ${total} ${total === 1 ? "slot" : "slots"} free`;

function lastSeen(iso: string) {
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : absoluteTime(iso);
}

function State({ runner, used }: { runner: Machine; used: number }) {
  const { state, refusing } = runner.machine;
  if (state === "quarantined")
    return (
      <StatusChip tone="danger" icon={<StatusDot />}>
        Taken out of service
      </StatusChip>
    );
  if (!runnerOnline(runner))
    return (
      <StatusChip
        tone="attention"
        icon={<StatusDot />}
        title={runner.lastSeenAt ? absoluteTime(runner.lastSeenAt) : undefined}
      >
        Not reachable
        {runner.lastSeenAt && ` since ${lastSeen(runner.lastSeenAt)}`}
      </StatusChip>
    );
  if (state === "draining" || refusing)
    return (
      <StatusChip
        tone={refusing ? "attention" : "neutral"}
        icon={<StatusDot />}
      >
        {used ? "Finishing up" : "Not taking work"}
      </StatusChip>
    );
  if (used)
    return (
      <StatusChip tone="info" icon={<StatusDot />}>
        Working on {used} {used === 1 ? "task" : "tasks"}
      </StatusChip>
    );
  if (!runner.harnesses.length)
    return (
      <StatusChip tone="attention" icon={<StatusDot />}>
        No coding tools
      </StatusChip>
    );
  return (
    <StatusChip tone="success" icon={<StatusDot />}>
      Ready
    </StatusChip>
  );
}

export function FactoryMachines() {
  const { organization, memberName } = useWorkspace();
  const { runners, sessions, complete } = useFactory();
  const search = useSearchParams();
  const router = useRouter();
  const list = factoryPaths.machines(organization.slug);
  const machines = runners.filter(
    (r): r is Machine => !!r.machine && !r.revokedAt,
  );
  const id = search.get("machine");
  const tasks = (runner: Machine) =>
    sessions.filter((s) => s.runnerId === runner.id);
  // A silent machine sends no more heartbeats to refresh its state.
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refresh((n) => n + 1), 30000);
    return () => clearInterval(timer);
  }, []);
  if (search.has("tools")) return <CodingTools />;
  const selected = machines.find((r) => r.id === id);
  if (selected)
    return (
      <MachinePage
        key={selected.id}
        runner={selected}
        tasks={tasks(selected)}
      />
    );
  const connect = (
    <Button render={<Link href={factoryPaths.addMachine(organization.slug)} />}>
      <Plus aria-hidden className="size-3.5" />
      <span className="sm:hidden">Connect</span>
      <span className="max-sm:hidden">Connect a machine</span>
    </Button>
  );
  const row = (runner: Machine) => {
    const used = tasks(runner).filter(inUse).length;
    const Icon = runner.personal ? Laptop : Server;
    return (
      <ListRow
        key={runner.id}
        href={factoryPaths.machine(organization.slug, runner.id)}
        leading={<Icon aria-hidden className="text-muted-foreground" />}
        title={<span className="font-medium">{runner.name}</span>}
        meta={
          <>
            <span>
              {runner.harnesses.map((h) => toolName(h.id)).join(", ") ||
                "No tools reported"}
            </span>
            <span>
              Machine <code>{runner.version}</code>
            </span>
            {runner.ownerId && <span>{memberName(runner.ownerId)}</span>}
            <span className="tabular-nums">
              {room(used, runner.maxSessions)}
            </span>
          </>
        }
        chips={<State runner={runner} used={used} />}
        className="max-sm:flex-wrap max-sm:gap-y-1.5 max-sm:py-3 max-sm:[&>span:last-child]:w-full max-sm:[&>span:last-child]:pl-8"
      />
    );
  };
  return (
    <FactoryPage
      title="Machines"
      icon={<Server />}
      meta={
        machines.length > 0 && (
          <span>
            {machines.filter((r) => runnerOnline(r)).length} of{" "}
            {machines.length} online
          </span>
        )
      }
      actions={
        <>
          <Button
            aria-label="Coding tools"
            variant="secondary"
            render={<Link href={factoryPaths.codingTools(organization.slug)} />}
          >
            {" "}
            <Wrench aria-hidden />
            <span className="max-sm:hidden">Coding tools</span>
          </Button>
          {machines.length > 0 && connect}
        </>
      }
    >
      {organization.parts.work && (
        <HostedRunnerPanel runners={runners} sessions={sessions} />
      )}
      {!complete && !machines.length ? (
        <LoadingState label="Loading machines" />
      ) : !machines.length ? (
        <MissingState
          headingLevel={2}
          icon={Server}
          illustration="planning"
          title="No machine connected"
          action={connect}
        >
          Agents write code on a computer or server of yours.
        </MissingState>
      ) : (
        <>
          <Panel title="For everyone">
            {machines.filter((r) => !r.personal).map(row)}
          </Panel>
          <Panel title="Personal">
            {machines.filter((r) => r.personal).map(row)}
          </Panel>
        </>
      )}
      {id && complete && (
        <p role="status">This machine is no longer available.</p>
      )}
      {search.has("add") && (
        <ConnectMachine
          machines={machines}
          onClose={() => router.replace(list)}
        />
      )}
    </FactoryPage>
  );
}

function MachinePage({
  runner,
  tasks,
}: {
  runner: Machine;
  tasks: SessionEntity[];
}) {
  const { organization, memberName, userId, isAdmin } = useWorkspace();
  const { agentById } = useFactory();
  const report = runner.machine;
  const current = tasks.filter(inUse);
  const used = current.length;
  const recent = tasks.filter((s) => !!s.completedAt).slice(0, 5);
  const problems = [
    !runnerOnline(runner) &&
      "Check that the machine can reach Lictory and that its service is running.",
    runner.lastError &&
      `${runner.lastError.message} (${relativeTime(runner.lastError.at)})`,
    report.refusing &&
      "The machine has stopped accepting tasks. Check its service log.",
    report.updateFailed &&
      `The update to ${report.updateFailed} failed. Check the service log and run the installer again.`,
    !runner.harnesses.length &&
      "No coding tools are available. Check the engine image and the machine’s connection.",
  ].filter(Boolean);
  return (
    <FactoryPage
      title={runner.name}
      icon={<Server />}
      back={{
        href: factoryPaths.machines(organization.slug),
        label: "Back to machines",
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <State runner={runner} used={used} />
        <span className="mr-auto text-[13px] text-muted-foreground">
          {runner.ownerId
            ? `Personal · ${memberName(runner.ownerId)}`
            : "For everyone"}
        </span>
        {(isAdmin || runner.ownerId === userId) && (
          <MachineActions runner={runner} />
        )}
      </div>
      {problems.length > 0 && (
        <div
          role="status"
          className="flex gap-3 rounded-xl bg-warning/8 px-4 py-3 text-[13px] ring-1 ring-warning/25 ring-inset"
        >
          <TriangleAlert
            className="mt-0.5 size-4 shrink-0 text-warning"
            aria-hidden
          />
          <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
            {problems.map((text, i) => (
              <p key={i}>{text}</p>
            ))}
            <p>
              On the machine, run <code>sudo lictory-machine doctor</code>.
            </p>
          </div>
        </div>
      )}
      <Panel
        title="Current tasks"
        count={current.length}
        empty="No tasks running here."
      >
        {current.map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            agent={agentById.get(session.agentId)}
            log
          />
        ))}
      </Panel>
      <div className="grid items-start gap-5 @min-[46rem]/frame:grid-cols-2">
        <Panel
          title="Machine report"
          actions={
            runner.lastSeenAt && (
              <time
                dateTime={runner.lastSeenAt}
                title={absoluteTime(runner.lastSeenAt)}
                className="text-xs text-muted-foreground"
              >
                {relativeTime(runner.lastSeenAt)}
              </time>
            )
          }
        >
          {[
            [
              "Computer",
              [runner.hostname, osLabel(runner.os), runner.arch]
                .filter(Boolean)
                .join(" · "),
            ],
            ["Version", runner.version],
            ["Engine", report.engineVersion || "Unknown"],
            [
              "Updates",
              report.updating
                ? `Updating to ${report.updating}`
                : report.updates
                  ? "Automatic"
                  : "Manual",
            ],
            ["Task slots", room(used, runner.maxSessions)],
            ["Processors", report.cpus],
            [
              "Memory",
              report.freeMemoryMb == null
                ? size(report.memoryMb)
                : `${size(report.freeMemoryMb)} free of ${size(report.memoryMb)}`,
            ],
            ["Disk", `${size(report.freeDiskMb)} free`],
            [
              "Isolation",
              runner.isolation === "container"
                ? "One container per attempt"
                : "Separate processes",
            ],
            ["Connected", absoluteTime(runner.registeredAt)],
          ].map(([label, value]) => (
            <li
              key={label}
              className="flex justify-between gap-3 px-3.5 py-2 text-[13px]"
            >
              <span className="text-muted-foreground">{label}</span>
              <span className="min-w-0 text-right [overflow-wrap:anywhere]">
                {value}
              </span>
            </li>
          ))}
        </Panel>
        <div className="space-y-5">
          <Panel
            title="Coding tools"
            more={{
              label: "All versions",
              href: factoryPaths.codingTools(organization.slug),
            }}
            empty="No tools reported."
          >
            {runner.harnesses.map((h) => (
              <li
                className="flex justify-between gap-3 px-3.5 py-2.5 text-[13px]"
                key={h.id}
              >
                {toolName(h.id)}
                <span className="font-mono text-xs text-muted-foreground">
                  {h.version ?? "Version unknown"}
                </span>
              </li>
            ))}
          </Panel>
          <SignIns runnerId={runner.id} />
        </div>
      </div>
      <Panel title="Recent tasks">
        {recent.map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            agent={agentById.get(session.agentId)}
            log
          />
        ))}
      </Panel>
    </FactoryPage>
  );
}

function SignIns({ runnerId }: { runnerId: string }) {
  const { organization } = useWorkspace();
  const { data, error, reload } = useSettingsQuery<{
    connections: ModelConnectionView[];
  }>("listModelConnections");
  const rows = data?.connections.flatMap(
    (plan) =>
      plan.signIns
        ?.filter((s) => s.runnerId === runnerId)
        .map((s) => ({ plan, s })) ?? [],
  );
  return (
    <Panel
      title="Sign-ins"
      more={{
        label: "Models",
        href: paths.settings(organization.slug, "models"),
      }}
      empty={
        error ? (
          <>
            {error}{" "}
            <Button size="sm" variant="secondary" onClick={reload}>
              Try again
            </Button>
          </>
        ) : data ? (
          "No coding plans to show."
        ) : (
          "Checking sign-ins…"
        )
      }
    >
      {rows?.map(({ plan, s }) => (
        <ListRow
          key={plan.id}
          title={plan.name}
          href={
            paths.settings(organization.slug, "models") +
            "?" +
            new URLSearchParams({ plan: plan.id, machine: runnerId }).toString()
          }
          meta={
            <>
              {s.account && <span>{s.account}</span>}
              {s.until && <span>Expires {absoluteTime(s.until)}</span>}
              {s.problem && <span>{s.problem}</span>}
              {plan.settings &&
                plan.enabled &&
                !s.leaving &&
                (s.state === "ended" || s.state === "none") && (
                  <span>Sign in →</span>
                )}
            </>
          }
          chips={
            <StatusChip
              tone={
                s.leaving
                  ? "neutral"
                  : s.state === "signed_in"
                    ? "success"
                    : "attention"
              }
              icon={<StatusDot />}
            >
              {s.leaving
                ? "Signing out"
                : s.state === "signed_in"
                  ? "Signed in"
                  : s.state === "checking"
                    ? "Checking"
                    : s.state === "ended"
                      ? "Expired"
                      : "Signed out"}
            </StatusChip>
          }
        />
      ))}
    </Panel>
  );
}

const actions = {
  drain: [
    "Stop taking work",
    "Current tasks can finish. No new tasks will start here until you put the machine back.",
  ],
  quarantine: [
    "Take out of service",
    "Work here stops now. Other machines can continue from the last save. You can put this machine back later.",
  ],
  resume: [
    "Put back",
    "This machine can take new tasks as soon as it is ready.",
  ],
  remove: [
    "Remove",
    "Its credential will stop working. Tasks return to the queue. To connect it again you’ll need a new command.",
  ],
};
function MachineActions({ runner }: { runner: Machine }) {
  const { organization } = useWorkspace();
  const router = useRouter();
  const [step, setStep] = useState<keyof typeof actions>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!step) return;
    const input = { organizationId: organization.id, runnerId: runner.id };
    setBusy(true);
    try {
      if (step === "remove") {
        await callCapability("revokeRunner", input);
        router.replace(factoryPaths.machines(organization.slug));
      } else await callCapability("setMachineState", { ...input, step });
      setStep(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      {(["drain", "resume", "quarantine", "remove"] as const).map(
        (s) =>
          (s === "remove" || machine.allows(runner.machine.state, s)) && (
            <Button
              key={s}
              size="sm"
              variant={s === "remove" ? "ghost" : "secondary"}
              onClick={() => {
                setError(undefined);
                setStep(s);
              }}
            >
              {actions[s][0]}
            </Button>
          ),
      )}
      {step && (
        <Dialog
          title={`${actions[step][0]} — ${runner.name}?`}
          onClose={() => setStep(undefined)}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setStep(undefined)}
              >
                Cancel
              </Button>
              <Button
                disabled={busy}
                variant={
                  step === "remove" || step === "quarantine"
                    ? "danger"
                    : "primary"
                }
                onClick={submit}
              >
                {actions[step][0]}
              </Button>
            </>
          }
        >
          <p className="text-sm">{actions[step][1]}</p>
          {error && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}
