import { useId, useState } from "react";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  isFleet,
  runnerOnline,
  runnerWait,
  type RunnerEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import {
  repositoryName,
  type FleetReport,
  type WorkWait,
} from "@lictory/core/factory/protocol";
import { absoluteTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input } from "@lictory/ui/input";
import { Switch } from "@lictory/ui/switch";
import { useRouter } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";

type Fleet = RunnerEntity & { fleet: FleetReport };
type Offered = FleetReport["agents"][number];

export const fleetOf = (runner: RunnerEntity): Fleet | null =>
  !runner.revokedAt && isFleet(runner) ? runner : null;

// "Claude Code · claude-opus-5 · 60 min a session"
export const fleetAgentDetail = (agent: Offered) =>
  [agent.harness, agent.model, `${agent.minutes} min a session`]
    .filter(Boolean)
    .join(" · ");

function Wait({ who, wait }: { who?: string; wait: WorkWait }) {
  return (
    <span className="block text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))]">
      {who && `${who}: `}
      {wait.text}
      {wait.until && ` Tries again ${absoluteTime(wait.until)}.`}
    </span>
  );
}

// What a fleet takes, why something it takes does not start now, and which
// of its rules Lictory's merges leave out.
export function FleetOffer({ fleet }: { fleet: FleetReport }) {
  const { agents, repositories, rules } = fleet;
  const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const missing = [
    rules.checks && "required checks",
    rules.protectedPaths && "protected paths",
  ].filter(Boolean);
  return (
    <ul className="space-y-1 text-xs">
      {agents.map((agent) => (
        <li key={agent.id} className="break-words">
          <span className="font-medium">{agent.name}</span>{" "}
          <span className="text-muted-foreground">
            {fleetAgentDetail(agent)}
          </span>
          {agent.wait && <Wait wait={agent.wait} />}
        </li>
      ))}
      {repositories.map(({ url, waits }) => {
        // An agent that starts nowhere says so once, above.
        const waiting = Object.entries(waits).filter(
          ([id]) => !agents.find((a) => a.id === id)?.wait,
        );
        const [first] = waiting;
        const same =
          first !== undefined &&
          waiting.length === agents.filter((a) => !a.wait).length &&
          waiting.every(([, wait]) => wait.text === first[1].text);
        return (
          <li key={url ?? ""} className="break-words">
            <span className="font-medium">
              {url === null ? "Work without a repository" : repositoryName(url)}
            </span>
            {same ? (
              <Wait wait={first[1]} />
            ) : (
              waiting.map(([id, wait]) => (
                <Wait key={id} who={nameOf(id)} wait={wait} />
              ))
            )}
          </li>
        );
      })}
      {missing.length > 0 && (
        <li className="text-muted-foreground">
          Its {missing.join(" and ")} hold back automatic merges, not a
          person’s.
        </li>
      )}
    </ul>
  );
}

const TEST_PROMPT =
  "This is a test of the connection. Call listOrganizations with Lictory's tools, then finish with one sentence that says what it returned. Change nothing.";

// Runs a session on the fleet, which proves the way there and back: the
// claim, the machine, the model and Lictory's tools. An agent of the
// fleet's nobody here points at yet gets one first.
export function FleetTest({ runner }: { runner: Fleet }) {
  const { organization, userId } = useWorkspace();
  const { agents } = useFactory();
  const router = useRouter();
  const ready = runner.fleet.agents.filter(
    (a) => !runnerWait(runner, { fleetAgentId: a.id }, null),
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const ids = { agent: useId(), name: useId(), shared: useId() };
  const offered = ready.find((a) => a.id === chosen) ?? ready[0];
  if (!offered) return null;
  const existing = agents.find(
    (a) =>
      a.fleetAgentId === offered.id &&
      !a.archivedAt &&
      (a.shared || a.ownerId === userId),
  );
  const called = (name ?? offered.name).trim();
  const test = async () => {
    setPending(true);
    setError(null);
    try {
      const agentId = existing?.id ?? crypto.randomUUID();
      if (!existing) {
        const handle = called
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^[^a-z]+/, "");
        await callCapability("createAgent", {
          organizationId: organization.id,
          agentId,
          kind: "runner",
          name: called.slice(0, 60),
          handle: `${handle.slice(0, 24) || "agent"}_${agentId.slice(0, 4)}`,
          fleetAgentId: offered.id,
          access: "write",
          shared,
        });
      }
      const { session } = await callCapability<{ session: SessionEntity }>(
        "startAgentSession",
        {
          organizationId: organization.id,
          agentId,
          title: "Test the connection",
          prompt: TEST_PROMPT,
        },
      );
      router.push(factoryPaths.session(organization.slug, session.id));
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void test();
      }}
    >
      {ready.length > 1 && (
        <div className="space-y-1.5">
          <label htmlFor={ids.agent} className="text-[13px] font-medium">
            Runs
          </label>
          <DropdownSelect
            id={ids.agent}
            value={offered.id}
            onValueChange={(id) => {
              setChosen(id);
              setName(null);
            }}
            className="w-full"
          >
            {ready.map((a) => (
              <DropdownSelectOption key={a.id} value={a.id}>
                {a.name}
              </DropdownSelectOption>
            ))}
          </DropdownSelect>
        </div>
      )}
      {!existing && (
        <>
          <div className="space-y-1.5">
            <label htmlFor={ids.name} className="text-[13px] font-medium">
              New agent’s name
            </label>
            <Input
              id={ids.name}
              value={name ?? offered.name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <label
            htmlFor={ids.shared}
            className="flex items-center gap-3 text-[13px]"
          >
            <Switch
              id={ids.shared}
              checked={shared}
              onCheckedChange={setShared}
            />
            Others may start sessions with it
          </label>
        </>
      )}
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        disabled={pending || !called || !runnerOnline(runner)}
      >
        {pending
          ? "Starting…"
          : existing
            ? `Test with ${existing.name}`
            : "Create agent and test"}
      </Button>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
