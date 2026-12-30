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
import {
  errorText,
  intlLocale,
  msg,
  tr,
  trc,
  trServer,
} from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

type Machine = RunnerEntity & { machine: NonNullable<RunnerEntity["machine"]> };
const toolName = (id: string) => harnessLabels[id as HarnessId] ?? id;
const size = (mb: number) =>
  mb < 1024
    ? `${mb} MB`
    : `${(+(mb / 1024).toFixed(1)).toLocaleString(intlLocale(), { useGrouping: false })} GB`;
const inUse = (s: SessionEntity) =>
  takesSlot(s.status) || s.status === "waiting";
const room = (used: number, total: number) =>
  tr(
    {
      one: "{free} of {count} slot free",
      other: "{free} of {count} slots free",
    },
    { free: Math.max(0, total - used), count: total },
  );

function lastSeen(iso: string) {
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(intlLocale(), {
        hour: "numeric",
        minute: "2-digit",
      })
    : absoluteTime(iso);
}

function State({ runner, used }: { runner: Machine; used: number }) {
  const { state, refusing } = runner.machine;
  if (state === "quarantined")
    return (
      <StatusChip tone="danger" icon={<StatusDot />}>
        {tr("Taken out of service")}
      </StatusChip>
    );
  if (!runnerOnline(runner))
    return (
      <StatusChip
        tone="attention"
        icon={<StatusDot />}
        title={runner.lastSeenAt ? absoluteTime(runner.lastSeenAt) : undefined}
      >
        {runner.lastSeenAt
          ? tr("Not reachable since {time}", {
              time: lastSeen(runner.lastSeenAt),
            })
          : tr("Not reachable")}
      </StatusChip>
    );
  if (state === "draining" || refusing)
    return (
      <StatusChip
        tone={refusing ? "attention" : "neutral"}
        icon={<StatusDot />}
      >
        {used ? tr("Finishing up") : tr("Not taking work")}
      </StatusChip>
    );
  if (used)
    return (
      <StatusChip tone="info" icon={<StatusDot />}>
        {tr(
          { one: "Working on {count} task", other: "Working on {count} tasks" },
          { count: used },
        )}
      </StatusChip>
    );
  if (!runner.harnesses.length)
    return (
      <StatusChip tone="attention" icon={<StatusDot />}>
        {tr("No coding tools")}
      </StatusChip>
    );
  return (
    <StatusChip tone="success" icon={<StatusDot />}>
      {trc("machine", "Ready")}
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
      <span className="sm:hidden">{tr("Connect")}</span>
      <span className="max-sm:hidden">{tr("Connect a machine")}</span>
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
                tr("No tools reported")}
            </span>
            <span>
              {rich("Machine {version}", {
                version: <code>{runner.version}</code>,
              })}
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
      title={tr("Machines")}
      icon={<Server />}
      meta={
        machines.length > 0 && (
          <span>
            {tr("{online} of {total} online", {
              online: machines.filter((r) => runnerOnline(r)).length,
              total: machines.length,
            })}
          </span>
        )
      }
      actions={
        <>
          <Button
            aria-label={tr("Coding tools")}
            variant="secondary"
            render={<Link href={factoryPaths.codingTools(organization.slug)} />}
          >
            {" "}
            <Wrench aria-hidden />
            <span className="max-sm:hidden">{tr("Coding tools")}</span>
          </Button>
          {machines.length > 0 && connect}
        </>
      }
    >
      {organization.parts.work && (
        <HostedRunnerPanel runners={runners} sessions={sessions} />
      )}
      {!complete && !machines.length ? (
        <LoadingState label={tr("Loading machines")} />
      ) : !machines.length ? (
        <MissingState
          headingLevel={2}
          icon={Server}
          illustration="recovery"
          title={tr("No machine connected")}
          action={connect}
        >
          {tr("Agents write code on a computer or server of yours.")}
        </MissingState>
      ) : (
        <>
          <Panel title={tr("For everyone")}>
            {machines.filter((r) => !r.personal).map(row)}
          </Panel>
          <Panel title={tr("Personal")}>
            {machines.filter((r) => r.personal).map(row)}
          </Panel>
        </>
      )}
      {id && complete && (
        <p role="status">{tr("This machine is no longer available.")}</p>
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
      tr(
        "Check that the machine can reach Lictory and that its service is running.",
      ),
    runner.lastError &&
      `${trServer(runner.lastError.message)} (${relativeTime(runner.lastError.at)})`,
    report.refusing &&
      tr("The machine has stopped accepting tasks. Check its service log."),
    report.updateFailed &&
      tr(
        "The update to {version} failed. Check the service log and run the installer again.",
        { version: report.updateFailed },
      ),
    !runner.harnesses.length &&
      tr(
        "No coding tools are available. Check the engine image and the machine’s connection.",
      ),
  ].filter(Boolean);
  return (
    <FactoryPage
      title={runner.name}
      icon={<Server />}
      back={{
        href: factoryPaths.machines(organization.slug),
        label: tr("Back to machines"),
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <State runner={runner} used={used} />
        <span className="mr-auto text-[13px] text-muted-foreground">
          {runner.ownerId
            ? tr("Personal · {name}", { name: memberName(runner.ownerId) })
            : tr("For everyone")}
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
              {rich("On the machine, run {command}.", {
                command: <code>sudo lictory-machine doctor</code>,
              })}
            </p>
          </div>
        </div>
      )}
      <Panel
        title={tr("Current tasks")}
        count={current.length}
        empty={tr("No tasks running here.")}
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
          title={tr("Machine report")}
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
              tr("Computer"),
              [runner.hostname, osLabel(runner.os), runner.arch]
                .filter(Boolean)
                .join(" · "),
            ],
            [tr("Version"), runner.version],
            [tr("Engine"), report.engineVersion || trc("feminine", "Unknown")],
            [
              tr("Updates"),
              report.updating
                ? tr("Updating to {version}", { version: report.updating })
                : report.updates
                  ? trc("updates", "Automatic")
                  : trc("updates", "Manual"),
            ],
            [tr("Task slots"), room(used, runner.maxSessions)],
            [tr("Processors"), report.cpus],
            [
              tr("Memory"),
              report.freeMemoryMb == null
                ? size(report.memoryMb)
                : tr("{free} free of {total}", {
                    free: size(report.freeMemoryMb),
                    total: size(report.memoryMb),
                  }),
            ],
            [tr("Disk"), tr("{size} free", { size: size(report.freeDiskMb) })],
            [
              tr("Isolation"),
              runner.isolation === "container"
                ? tr("One container per attempt")
                : tr("Separate processes"),
            ],
            [trc("feminine", "Connected"), absoluteTime(runner.registeredAt)],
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
            title={tr("Coding tools")}
            more={{
              label: tr("All versions"),
              href: factoryPaths.codingTools(organization.slug),
            }}
            empty={tr("No tools reported.")}
          >
            {runner.harnesses.map((h) => (
              <li
                className="flex justify-between gap-3 px-3.5 py-2.5 text-[13px]"
                key={h.id}
              >
                {toolName(h.id)}
                <span className="font-mono text-xs text-muted-foreground">
                  {h.version ?? tr("Version unknown")}
                </span>
              </li>
            ))}
          </Panel>
          <SignIns runnerId={runner.id} />
        </div>
      </div>
      <Panel title={tr("Recent tasks")}>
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
      title={tr("Sign-ins")}
      more={{
        label: tr("Models"),
        href: paths.settings(organization.slug, "models"),
      }}
      empty={
        error ? (
          <>
            {error}{" "}
            <Button size="sm" variant="secondary" onClick={reload}>
              {tr("Try again")}
            </Button>
          </>
        ) : data ? (
          tr("No coding plans to show.")
        ) : (
          tr("Checking sign-ins…")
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
              {s.until && (
                <span>
                  {tr("Expires {time}", { time: absoluteTime(s.until) })}
                </span>
              )}
              {s.problem && <span>{trServer(s.problem)}</span>}
              {plan.settings &&
                plan.enabled &&
                !s.leaving &&
                (s.state === "ended" || s.state === "none") && (
                  <span>{tr("Sign in →")}</span>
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
                ? tr("Signing out")
                : s.state === "signed_in"
                  ? tr("Signed in")
                  : s.state === "checking"
                    ? tr("Checking")
                    : s.state === "ended"
                      ? tr("Expired")
                      : tr("Signed out")}
            </StatusChip>
          }
        />
      ))}
    </Panel>
  );
}

const actions = {
  drain: {
    label: msg("Stop taking work"),
    title: (name: string) => tr("Stop taking work — {name}?", { name }),
    text: msg(
      "Current tasks can finish. No new tasks will start here until you put the machine back.",
    ),
  },
  quarantine: {
    label: msg("Take out of service"),
    title: (name: string) => tr("Take out of service — {name}?", { name }),
    text: msg(
      "Work here stops now. Other machines can continue from the last save. You can put this machine back later.",
    ),
  },
  resume: {
    label: msg("Put back"),
    title: (name: string) => tr("Put back — {name}?", { name }),
    text: msg("This machine can take new tasks as soon as it is ready."),
  },
  remove: {
    label: msg("Remove"),
    title: (name: string) => tr("Remove — {name}?", { name }),
    text: msg(
      "Its credential will stop working. Tasks return to the queue. To connect it again you’ll need a new command.",
    ),
  },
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
      setError(errorText(e, tr("The request failed. Try again.")));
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
              {tr(actions[s].label)}
            </Button>
          ),
      )}
      {step && (
        <Dialog
          title={actions[step].title(runner.name)}
          onClose={() => setStep(undefined)}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setStep(undefined)}
              >
                {tr("Cancel")}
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
                {tr(actions[step].label)}
              </Button>
            </>
          }
        >
          <p className="text-sm">{tr(actions[step].text)}</p>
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
