import { lazy, Suspense, useState } from "react";
import {
  Check,
  CircleAlert,
  KeyRound,
  Monitor,
  Plus,
  RefreshCw,
} from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  ModelConnectionView,
  PlanSignInView,
} from "@lictory/core/gateway/connections";
import { relativeTime, absoluteTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { StatusChip } from "@lictory/ui/status-chip";
import { toast } from "@lictory/ui/toast";
import { CommandBlock } from "@lictory/ui/command-block";
import { Link, useSearchParams } from "@lictory/platform/lib/navigation";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  message,
  QueryState,
  SettingsDialog,
  useSettingsQuery,
} from "./factory-fields";
import { Dialog } from "@lictory/ui/dialog";
import { codingTools } from "@lictory/machine-protocol/profiles";
import { ModelForm } from "./model-form";

export function OrganizationModels() {
  const query = useSettingsQuery<{ connections: ModelConnectionView[] }>(
    "listModelConnections",
  );
  const [adding, setAdding] = useState(false);
  const plan = useSearchParams().get("plan");
  const connections = query.data?.connections.toSorted(
    (a, b) => Number(b.id === plan) - Number(a.id === plan),
  );
  return (
    <SettingsSection
      id="model-connections"
      icon={<KeyRound />}
      title="Model connections"
      description="Agents on machines use a provider key or a coding plan."
      action={
        <Button onClick={() => setAdding(true)}>
          <Plus aria-hidden className="size-3.5" />
          Connect a model
        </Button>
      }
    >
      {!connections ? (
        <QueryState query={query} />
      ) : (
        <SettingsList
          isEmpty={!connections.length}
          empty="No models yet. Connect one to give an agent its first task."
        >
          {connections.map((c) => (
            <Connection key={c.id} connection={c} reload={query.reload} />
          ))}
        </SettingsList>
      )}
      {adding && (
        <ModelForm
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            query.reload();
          }}
        />
      )}
    </SettingsSection>
  );
}

function Connection({
  connection: c,
  reload,
}: {
  connection: ModelConnectionView;
  reload: () => void;
}) {
  const { organization, userId } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);
  const ids = { organizationId: organization.id, connectionId: c.id };
  const signedIn = c.signedIn;
  const blocked = !!c.agents.length && !!c.settings;
  async function check() {
    setChecking(true);
    setError(undefined);
    try {
      const { connection } = await callCapability<{
        connection: ModelConnectionView;
      }>("checkModelConnection", ids);
      if (!connection.problem)
        toast({ type: "success", title: c.name + " answered" });
      reload();
    } catch (e) {
      setError(message(e));
    } finally {
      setChecking(false);
    }
  }
  return (
    <div className="space-y-3 px-5 py-4 text-[13px] wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-52">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{c.name}</span>
            {!c.enabled ? (
              <StatusChip>Off</StatusChip>
            ) : c.problem ? (
              <StatusChip tone="danger" icon={<CircleAlert />}>
                Needs attention
              </StatusChip>
            ) : c.signIns && !signedIn ? (
              <StatusChip tone="attention">Sign in needed</StatusChip>
            ) : c.checkedAt || signedIn ? (
              <StatusChip tone="success" icon={<Check />}>
                {signedIn ? "Signed in" : "Connected"}
              </StatusChip>
            ) : null}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {[
              c.owner
                ? c.owner.id === userId
                  ? "Personal · Only you"
                  : "Personal · " + c.owner.name
                : "Organization",
              c.providerLabel !== c.name && c.providerLabel,
            ]
              .filter(Boolean)
              .join(" · ")}
            {c.checkedAt && (
              <span title={absoluteTime(c.checkedAt)}>
                {" "}
                · Checked {relativeTime(c.checkedAt)}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center">
          {c.steps.includes("check") && (
            <Button
              size="sm"
              variant="ghost"
              title="The provider may bill one word"
              disabled={checking}
              onClick={check}
            >
              {checking ? "Checking…" : "Check"}
            </Button>
          )}
          {c.steps.includes("change") && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setEditing(true)}
            >
              Edit
            </Button>
          )}
          {c.steps.includes("remove") && (
            <Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>
              Remove
            </Button>
          )}
        </div>
      </div>
      <InlineError>{error ?? c.problem ?? undefined}</InlineError>
      {c.models.length > 0 && (
        <details>
          <summary className="cursor-pointer rounded-sm text-xs font-medium focus-ring outline-none">
            {c.models.length} {c.models.length === 1 ? "model" : "models"} ·{" "}
            {c.models[0]!.label ?? c.models[0]!.id} by default
          </summary>
          <p className="my-2 text-xs text-muted-foreground">
            Input and output per million tokens
          </p>
          {c.models.map((model) => (
            <div
              key={model.id}
              className="flex flex-wrap justify-between gap-x-3 py-1 text-xs"
            >
              <span>{model.label ?? model.id}</span>
              {model.price ? (
                <span className="tabular-nums">
                  ${model.price.input} in · ${model.price.output} out
                </span>
              ) : (
                <span className="text-warning">Price unknown</span>
              )}
            </div>
          ))}
        </details>
      )}
      {c.signIns && (
        <PlanMachines connection={c} machines={c.signIns} reload={reload} />
      )}
      {editing && (
        <ModelForm
          connection={c}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
      {removing && (
        <SettingsDialog
          title={"Remove " + c.name + "?"}
          danger
          action="Remove"
          disabled={blocked}
          onClose={() => setRemoving(false)}
          save={async () => {
            await callCapability("removeModelConnection", ids);
            setRemoving(false);
            reload();
          }}
        >
          <p>
            Tasks using this connection lose model access immediately.{" "}
            {c.signIns
              ? "The plan signs out on every machine."
              : "Lictory forgets the key."}{" "}
            Past spend stays in reports.
          </p>
          {c.agents.length > 0 && (
            <div>
              {blocked
                ? "Choose a different connection for these agents first."
                : "These agents will lose this connection."}
              {c.agents.map((a) => (
                <Link
                  className="mt-1 block w-fit rounded-sm underline underline-offset-2 focus-ring outline-none"
                  key={a.id}
                  href={factoryPaths.agent(organization.slug, a.id)}
                >
                  {a.name}
                </Link>
              ))}
            </div>
          )}
        </SettingsDialog>
      )}
    </div>
  );
}

const PlanTerminal = lazy(() => import("./plan-terminal"));
function PlanMachines({
  connection,
  machines,
  reload,
}: {
  connection: ModelConnectionView;
  machines: PlanSignInView[];
  reload: () => void;
}) {
  const { organization } = useWorkspace();
  const selected = useSearchParams().get("machine");
  const [terminal, setTerminal] = useState<{ path: string; machine: string }>();
  const [starting, setStarting] = useState(false);
  async function begin(machine: PlanSignInView) {
    setStarting(true);
    try {
      const { path } = await callCapability<{ path: string }>(
        "startModelSignIn",
        {
          organizationId: organization.id,
          connectionId: connection.id,
          runnerId: machine.runnerId,
        },
      );
      setTerminal({ path, machine: machine.machine });
    } catch (error) {
      toast({
        type: "error",
        title: "Could not start sign-in",
        description: message(error),
      });
    } finally {
      setStarting(false);
    }
  }
  const [leaving, setLeaving] = useState<PlanSignInView>();
  const states = {
    none: "Not signed in",
    checking: "Checking",
    signed_in: "Signed in",
    ended: "Sign-in ended",
  };
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-medium">
          <Monitor aria-hidden className="size-3.5" />
          Machines
        </span>
        <Button size="sm" variant="ghost" onClick={reload}>
          <RefreshCw aria-hidden className="size-3" />
          Refresh
        </Button>
      </div>
      {!machines.length && (
        <p className="py-1 text-xs text-muted-foreground">
          {connection.settings ? (
            <Link
              className="rounded-sm underline underline-offset-2 focus-ring outline-none"
              href={factoryPaths.machines(organization.slug)}
            >
              Connect a machine with this coding tool.
            </Link>
          ) : (
            "No machines signed in."
          )}
        </p>
      )}
      {machines
        .toSorted(
          (a, b) =>
            Number(b.runnerId === selected) - Number(a.runnerId === selected),
        )
        .map((m) => (
          <div
            key={m.runnerId}
            className="flex flex-wrap items-center justify-between gap-2 border-t py-2"
          >
            <div>
              <span className="font-medium">{m.machine}</span>
              <div className="text-xs text-muted-foreground">
                {m.leaving ? "Signing out" : states[m.state]}
                {m.account && " · " + m.account}
                {m.until && " · Until " + absoluteTime(m.until)}
              </div>
              {m.problem && <p className="text-xs text-warning">{m.problem}</p>}
            </div>
            {connection.settings &&
              connection.enabled &&
              !m.leaving &&
              (m.state === "none" || m.state === "ended") && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={starting}
                  onClick={() => begin(m)}
                >
                  Sign in
                </Button>
              )}
            {!m.leaving &&
              (m.state === "signed_in" || m.state === "checking") &&
              connection.steps.includes("sign_out") && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setLeaving(m)}
                >
                  Sign out
                </Button>
              )}
          </div>
        ))}
      {connection.settings &&
        connection.enabled &&
        machines.some(
          (m) => !m.leaving && (m.state === "none" || m.state === "ended"),
        ) && (
          <CommandBlock
            label="Or run on the machine"
            copyLabel="Copy sign-in command"
          >
            {`sudo lictory-machine sign-in ${/^[a-zA-Z0-9 ._-]+$/.test(connection.name) ? "'" + connection.name + "'" : connection.id}`}
          </CommandBlock>
        )}
      {terminal && connection.codingTool && (
        <Dialog
          title={`Sign in to ${connection.name} on ${terminal.machine}`}
          description="Follow the coding tool’s instructions. The login stays on this machine."
          onClose={() => {
            setTerminal(undefined);
            reload();
          }}
          width="max-w-3xl"
        >
          <Suspense fallback={<p className="text-sm">Opening the terminal…</p>}>
            <PlanTerminal
              path={terminal.path}
              label={codingTools[connection.codingTool].label}
              hosts={codingTools[connection.codingTool].plan?.page ?? []}
              onResult={({ account, problem }) => {
                setTerminal(undefined);
                reload();
                if (problem)
                  toast({
                    type: "error",
                    title: "Sign-in failed",
                    description: problem,
                  });
                else
                  toast({
                    type: "success",
                    title: account
                      ? `Signed in as ${account}`
                      : `Signed in on ${terminal.machine}`,
                  });
              }}
            />
          </Suspense>
        </Dialog>
      )}
      {leaving && (
        <SettingsDialog
          title={"Sign out on " + leaving.machine + "?"}
          action="Sign out"
          danger
          onClose={() => setLeaving(undefined)}
          save={async () => {
            await callCapability("signOutModelConnection", {
              organizationId: organization.id,
              connectionId: connection.id,
              runnerId: leaving.runnerId,
            });
            setLeaving(undefined);
            reload();
          }}
        >
          This machine will forget the login. New tasks using {connection.name}{" "}
          need a signed-in machine.
        </SettingsDialog>
      )}
    </div>
  );
}
