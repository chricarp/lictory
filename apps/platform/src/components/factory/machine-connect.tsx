import { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { RunnerEntity } from "@lictory/core/factory/entities";
import { Button } from "@lictory/ui/button";
import { CommandBlock } from "@lictory/ui/command-block";
import { Dialog } from "@lictory/ui/dialog";
import { RadioCards } from "@lictory/platform/components/spaces/dialog";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useSetup } from "@lictory/platform/components/shell/home/setup-checklist";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { Link } from "@lictory/platform/lib/navigation";

type Location = "server" | "docker";
type Registration = { id: string; token: string; expiresAt: string };
export function ConnectMachine({
  machines,
  onClose,
}: {
  machines: RunnerEntity[];
  onClose: () => void;
}) {
  const { organization, isAdmin } = useWorkspace();
  const [location, setLocation] = useState<Location>(() =>
    /Macintosh|Windows/.test(navigator.userAgent) ? "docker" : "server",
  );
  const [scope, setScope] = useState<"organization" | "personal">(
    isAdmin && location === "server" ? "organization" : "personal",
  );
  const [registration, setRegistration] = useState<Registration>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const connected = machines.find((m) => m.id === registration?.id);
  const create = async () => {
    setPending(true);
    setError(undefined);
    try {
      setRegistration(
        await callCapability<Registration>("createRunnerRegistration", {
          organizationId: organization.id,
          personal: scope === "personal",
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog
      title="Connect a machine"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {registration ? "Close" : "Cancel"}
          </Button>
          {connected ? (
            <NextStep machineId={connected.id} />
          ) : (
            !registration && (
              <Button disabled={pending} onClick={create}>
                {pending ? "Creating…" : "Show command"}
              </Button>
            )
          )}
        </>
      }
    >
      {connected ? (
        <p
          role="status"
          className="flex items-center gap-2 text-sm [overflow-wrap:anywhere]"
        >
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success" />
          {connected.name} is connected.
        </p>
      ) : registration ? (
        <Install
          key={registration.id}
          docker={location === "docker"}
          registration={registration}
          onRenew={create}
          pending={pending}
        />
      ) : (
        <div className="space-y-4 text-[13px] leading-5">
          <RadioCards<Location>
            legend="Where will it run?"
            name="machine-location"
            value={location}
            disabled={pending}
            onChange={(next) => {
              setLocation(next);
              setScope(
                isAdmin && next === "server" ? "organization" : "personal",
              );
            }}
            options={[
              {
                value: "server",
                label: "A Linux server",
                description: "A service that stays online",
              },
              {
                value: "docker",
                label: "This computer (Docker)",
                description: "While Docker is running",
              },
            ]}
          />
          {isAdmin ? (
            <RadioCards
              legend="Whose agents can run here?"
              name="machine-scope"
              columns={2}
              disabled={pending}
              value={scope}
              onChange={setScope}
              options={[
                {
                  value: "organization",
                  label: "For everyone",
                  description: "Anyone in this organization",
                },
                {
                  value: "personal",
                  label: "Only for me",
                  description: "Only agents I own",
                },
              ]}
            />
          ) : (
            <p>This machine will run only your agents.</p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </Dialog>
  );
}

// What the machine was connected for comes next: the rest of the set-up, or
// the machine itself once everything stands.
function NextStep({ machineId }: { machineId: string }) {
  const { organization } = useWorkspace();
  const { steps, ready } = useSetup();
  const org = organization.slug;
  if (!ready) return null;
  const left = steps.some(
    (s) => !s.done && ["code", "model", "task"].includes(s.id),
  );
  return (
    <Button
      render={
        <Link href={left ? `/${org}` : factoryPaths.machine(org, machineId)} />
      }
    >
      {left ? "Continue set-up" : "View machine"}
    </Button>
  );
}

function Install({
  docker,
  registration,
  onRenew,
  pending,
}: {
  docker: boolean;
  registration: Registration;
  onRenew: () => void;
  pending: boolean;
}) {
  const [expired, setExpired] = useState(false);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(registration.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [registration.expiresAt]);
  if (expired)
    return (
      <div className="space-y-3">
        <p role="status" className="text-sm">
          The command expired. Create a new one to connect this machine.
        </p>
        <Button onClick={onRenew} disabled={pending}>
          Create another command
        </Button>
      </div>
    );
  const url = window.location.origin;
  const command = docker
    ? `curl -fsSL ${url}/api/machine/docker.sh | sh -s -- ${registration.token}`
    : manual
      ? `lictory-machine connect --url ${url} --token ${registration.token} && lictory-machine start`
      : `curl -fsSL ${url}/api/machine/install.sh | sudo sh -s -- ${registration.token}`;
  return (
    <div className="space-y-3 text-[13px] leading-5">
      <p>
        {docker
          ? "Run this in a terminal with Docker running. On Windows, use WSL. The machine controls Docker on this computer. Agents run in separate containers."
          : manual
            ? "With lictory-machine installed, run this in a terminal. For Podman, set LICTORY_MACHINE_RUNTIME=podman first."
            : "Run this on the Linux machine with systemd, Git and Docker. It installs and starts the service."}
      </p>
      <CommandBlock
        label={manual ? "Connect and start" : "Install and connect"}
        copyLabel="Copy command"
      >
        {command}
      </CommandBlock>
      <p className="text-xs leading-5 text-muted-foreground">
        Keep this command private. The token works once for one hour, until{" "}
        <time dateTime={registration.expiresAt}>
          {new Date(registration.expiresAt).toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
        .
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status">Waiting for the machine…</span>
        {!docker && (
          <Button variant="ghost" size="sm" onClick={() => setManual(!manual)}>
            {manual ? "Use the installer" : "Already installed?"}
          </Button>
        )}
      </div>
    </div>
  );
}
