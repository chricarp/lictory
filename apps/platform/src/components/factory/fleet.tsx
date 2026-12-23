import { useId, useState } from "react";
import { ExternalLink } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  runnerOnline,
  type AgentEntity,
  type RunnerEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import {
  harnessLabels,
  repositoryName,
  type FleetReport,
} from "@lictory/core/factory/protocol";
import { absoluteTime } from "@lictory/core/lib/work-items";
import { Button, buttonClass } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { useRouter } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  expiresIn,
  shiftAddress,
  shiftConnectLink,
} from "@lictory/platform/components/factory/runner-install";
import { useFactory } from "@lictory/platform/components/factory/store";

type Fleet = RunnerEntity & { fleet: FleetReport };
const isFleet = (runner: RunnerEntity): runner is Fleet =>
  !runner.revokedAt && runner.fleet !== null;

// Connects a Shift fleet as an organization runner: its address, then a link
// that opens Shift with everything filled in, then the runner it registers.
export function ConnectFleet() {
  const { organization } = useWorkspace();
  const { runners } = useFactory();
  const [address, setAddress] = useState(
    () => runners.find(isFleet)?.fleet.url ?? "",
  );
  const [offer, setOffer] = useState<{
    link: string;
    expiresAt: string;
    // The runners there were: the next one is the fleet.
    known: Set<string>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const field = useId();
  const connected = offer
    ? runners.filter(isFleet).find((r) => !offer.known.has(r.id))
    : undefined;
  if (connected)
    return (
      <div className="space-y-3">
        <p role="status" className="text-[13px]">
          <span className="font-medium">{connected.name}</span> is connected.
        </p>
        <FleetOffer fleet={connected.fleet} />
        <FleetTest runner={connected} />
      </div>
    );
  if (offer)
    return (
      <div className="space-y-3">
        <a
          href={offer.link}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass({ variant: "primary" })}
        >
          Open Shift <ExternalLink aria-hidden className="size-3.5" />
        </a>
        <p role="status" className="text-xs text-muted-foreground">
          Waiting for Shift. The link works once and expires{" "}
          <time dateTime={offer.expiresAt}>{expiresIn(offer.expiresAt)}</time>.
        </p>
      </div>
    );
  const create = async () => {
    const shift = shiftAddress(address);
    if (!shift) {
      setError("Enter Shift's address, such as https://shift.example.com.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const { token, expiresAt } = await callCapability<{
        token: string;
        expiresAt: string;
      }>("createRunnerRegistration", {
        organizationId: organization.id,
        personal: false,
      });
      setOffer({
        link: shiftConnectLink(shift, window.location.origin, token),
        expiresAt,
        known: new Set(runners.map((r) => r.id)),
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor={field} className="text-[13px] font-medium">
          Shift’s address
        </label>
        <Input
          id={field}
          value={address}
          inputMode="url"
          autoComplete="off"
          placeholder="https://shift.example.com"
          aria-invalid={error ? true : undefined}
          onChange={(event) => setAddress(event.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending || !address.trim()}>
        {pending ? "Creating…" : "Create link"}
      </Button>
    </form>
  );
}

// What a fleet takes, and why something it takes does not start now.
export function FleetOffer({ fleet }: { fleet: FleetReport }) {
  const rows = [
    ...fleet.agents.map((agent) => ({
      key: `agent:${agent.name}`,
      name: agent.name,
      detail: `${harnessLabels[agent.harness]} · ${agent.model}`,
      wait: agent.wait,
    })),
    ...fleet.repositories.map((repository) => ({
      key: `repository:${repository.url}`,
      name: repositoryName(repository.url),
      detail: null,
      wait: repository.wait,
    })),
  ];
  return (
    <ul className="space-y-1 text-xs">
      {rows.map((row) => (
        <li key={row.key} className="break-words">
          <span className="font-medium">{row.name}</span>
          {row.detail && (
            <span className="text-muted-foreground"> {row.detail}</span>
          )}
          {row.wait && (
            <span className="block text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))]">
              {row.wait.text}
              {row.wait.until &&
                ` Tries again ${absoluteTime(row.wait.until)}.`}
            </span>
          )}
        </li>
      ))}
      {fleet.anyRepository && (
        <li className="text-muted-foreground">
          Any repository linked to a project
        </li>
      )}
    </ul>
  );
}

const TEST_PROMPT =
  "This is a test of the connection. Call listOrganizations with Lictory's tools, then finish with one sentence that says what it returned. Change nothing.";

// Runs a session on the fleet, which proves the way there and back: the
// claim, the machine, the model and Lictory's tools.
export function FleetTest({ runner }: { runner: Fleet }) {
  const { organization, userId } = useWorkspace();
  const { agents } = useFactory();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const offered = runner.fleet.agents.find((a) => !a.wait);
  if (!offered) return null;
  const runs = (agent: AgentEntity) =>
    agent.kind === "runner" &&
    !agent.archivedAt &&
    (agent.shared || agent.ownerId === userId) &&
    runner.fleet.agents.some(
      (a) =>
        !a.wait &&
        a.harness === agent.harness &&
        (!agent.model || a.model === agent.model),
    );
  const existing = agents.find(runs);
  const test = async () => {
    setPending(true);
    setError(null);
    try {
      let agentId = existing?.id;
      if (!agentId) {
        agentId = crypto.randomUUID();
        const handle = offered.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
        await callCapability("createAgent", {
          organizationId: organization.id,
          agentId,
          kind: "runner",
          name: offered.name.slice(0, 60),
          handle: `${handle.slice(0, 24)}_${agentId.slice(0, 4)}`,
          harness: offered.harness,
          model: offered.model,
          access: "write",
          shared: true,
        });
      }
      const { session } = await callCapability<{ session: SessionEntity }>(
        "startAgentSession",
        {
          organizationId: organization.id,
          agentId,
          runnerId: runner.id,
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
    <div className="space-y-2">
      <Button
        variant="secondary"
        size="sm"
        disabled={pending || !runnerOnline(runner)}
        onClick={() => void test()}
      >
        {pending
          ? "Starting…"
          : existing
            ? `Test with ${existing.name}`
            : `Create ${offered.name} and test`}
      </Button>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export const fleetOf = (runner: RunnerEntity) =>
  isFleet(runner) ? runner : null;
