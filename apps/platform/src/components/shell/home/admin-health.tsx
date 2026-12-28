import { useEffect, useState, useSyncExternalStore } from "react";
import { CircleOff, Cog, GitBranch, Server, Wrench } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { runnerOnline, waitsForRunner } from "@lictory/core/factory/entities";
import { agentSession } from "@lictory/core/contracts/state-machines";
import { paths } from "@lictory/core/lib/paths";
import { relativeTime } from "@lictory/core/lib/work-items";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useFactory } from "@lictory/platform/components/factory/store";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { Panel } from "@lictory/platform/components/shell/panel";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { SlackMark } from "@lictory/platform/components/identity/slack-mark";
import { tr, trServer } from "@lictory/core/i18n/text";

// What the organization's administrators must fix for work to go on, on
// their Home: machines of the organization that are offline or were never
// started, queued sessions no machine can take, and code host or Slack
// connections that stopped working. The instance's monitor alerts its
// operator about the same things (docs/operations/deployment.md); the
// administrator who can fix them is often someone else, so the product says
// it where they look. The server's own checks of the organization's
// background work (stuck or failing jobs, failed email, and for instance
// administrators the replication slot) come from getAdministratorHealth.
// Nothing here is a setting; it is derived state, and the card renders
// nothing while all is well.

type SlackHealth = { status: string; lastError: string | null };
// One of the server's checks (packages/core/src/domain/administrator-health.ts).
type AdministratorProblem = {
  key: string;
  title: string;
  detail: string;
  projectId?: string;
};

// A runner registered this long ago that never connected was forgotten,
// not still being installed.
const NOT_STARTED_GRACE = 15 * 60_000;

const noSubscribe = () => () => undefined;
const currentMinute = () => Math.floor(Date.now() / 60_000) * 60_000;

export function AdminHealthCard() {
  const { organization, isAdmin } = useWorkspace();
  if (!isAdmin) return null;
  return <Health key={organization.id} />;
}

function Health() {
  const { organization, directory } = useWorkspace();
  const { parts } = organization;
  const { runners, sessions, agentById } = useFactory();
  const { connections } = useCodeHosts();
  const slack = useSlackHealth(parts.work);
  const server = useServerHealth();
  const org = organization.slug;
  // A minute is precise enough for "offline": a stable snapshot of the
  // clock, read again with synchronized changes.
  const now = useSyncExternalStore(noSubscribe, currentMinute, () => 0);
  const down = runners.filter((runner) => {
    if (!parts.factory) return false;
    if (runner.revokedAt || runner.personal || runnerOnline(runner, now))
      return false;
    const started = runner.lastSeenAt !== runner.registeredAt;
    return started || now - Date.parse(runner.registeredAt) > NOT_STARTED_GRACE;
  });
  const stranded = sessions.filter(
    (s) =>
      parts.factory &&
      waitsForRunner(s, agentById.get(s.agentId), runners, now),
  );
  const brokenHosts = connections.filter(
    (c) => parts.factory && c.status === "invalid",
  );
  const rows = [
    ...down.map((runner) => {
      const started = runner.lastSeenAt !== runner.registeredAt;
      // Sessions it holds (they return to the queue when its lease runs
      // out) or that asked for it: only then does its absence stop work.
      const held = sessions.filter(
        (s) =>
          (s.runnerId === runner.id &&
            agentSession.allows(s.status, "requeue")) ||
          (s.requestedRunnerId === runner.id &&
            agentSession.allows(s.status, "assign")),
      ).length;
      return (
        <ListRow
          key={`runner:${runner.id}`}
          href={factoryPaths.machines(org)}
          leading={<CircleOff aria-hidden className="text-destructive" />}
          title={
            started
              ? tr("{runner} is offline", { runner: runner.name })
              : tr("{runner} was never started", { runner: runner.name })
          }
          meta={
            started && runner.lastSeenAt
              ? `${tr("Last seen {time}.", { time: relativeTime(runner.lastSeenAt) })} ${
                  held === 0
                    ? tr("No session needs it. Restart or revoke it.")
                    : tr(
                        {
                          one: "{count} session waits until it is back.",
                          other: "{count} sessions wait until it is back.",
                        },
                        { count: held },
                      )
                }`
              : tr("Run its start command on that machine.")
          }
        />
      );
    }),
    stranded.length > 0 && (
      <ListRow
        key="stranded"
        href={factoryPaths.machines(org)}
        leading={<Server aria-hidden className="text-warning" />}
        title={tr(
          {
            one: "{count} queued session waits for a machine",
            other: "{count} queued sessions wait for a machine",
          },
          { count: stranded.length },
        )}
        meta={tr(
          "No machine that can run its agent is online. Start or connect one.",
        )}
      />
    ),
    ...brokenHosts.map((connection) => (
      <ListRow
        key={`code:${connection.id}`}
        href={paths.settings(org, "code")}
        leading={<GitBranch aria-hidden className="text-destructive" />}
        title={tr("{connection} needs attention", {
          connection: connection.name,
        })}
        meta={
          connection.lastError
            ? trServer(connection.lastError)
            : tr(
                "Its credential stopped working. Replace it to resume pull requests and checks.",
              )
        }
      />
    )),
    slack?.status === "invalid" && (
      <ListRow
        key="slack"
        href={paths.settings(org, "integrations")}
        leading={<SlackMark />}
        title={tr("Slack needs attention")}
        meta={
          slack.lastError
            ? trServer(slack.lastError)
            : tr(
                "Slack refused the app's token. Reinstall it to resume mirroring.",
              )
        }
      />
    ),
    ...server.map((problem, index) => {
      const project = problem.projectId
        ? directory.projects.find((p) => p.id === problem.projectId)
        : undefined;
      if (problem.projectId && !project) return null;
      return (
        <ListRow
          key={`server:${problem.key}:${problem.projectId ?? index}`}
          href={
            problem.key === "intelligence_failed"
              ? paths.settings(org, "intelligence")
              : undefined
          }
          leading={<Cog aria-hidden className="text-destructive" />}
          title={
            project
              ? `${project.key}: ${trServer(problem.title)}`
              : trServer(problem.title)
          }
          meta={trServer(problem.detail)}
        />
      );
    }),
  ].filter(Boolean);
  return (
    <Panel
      title={tr("Needs an administrator")}
      icon={<Wrench />}
      count={rows.length}
    >
      {rows}
    </Panel>
  );
}

// The server's checks are read once per visit, like Slack's state: they
// change on the scale of minutes and only administrators read them.
function useServerHealth() {
  const { organization } = useWorkspace();
  const [problems, setProblems] = useState<AdministratorProblem[]>([]);
  useEffect(() => {
    let live = true;
    callCapability<{ problems: AdministratorProblem[] }>(
      "getAdministratorHealth",
      { organizationId: organization.id },
    )
      .then((reading) => {
        if (live) setProblems(reading.problems);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [organization.id]);
  return problems;
}

// The Slack connection's state is read once, not synchronized: it changes
// rarely, and only administrators read it.
function useSlackHealth(enabled: boolean) {
  const { organization } = useWorkspace();
  const [health, setHealth] = useState<SlackHealth | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    callCapability<{ connection: SlackHealth }>("getSlackConnection", {
      organizationId: organization.id,
    })
      .then((reading) => {
        if (live) setHealth(reading.connection);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [organization.id, enabled]);
  return enabled ? health : null;
}
