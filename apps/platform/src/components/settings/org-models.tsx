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
import { paths } from "@lictory/core/lib/paths";
import { useSessionUser } from "@lictory/platform/lib/session";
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
  Choice,
  message,
  QueryState,
  SettingsDialog,
  useSettingsQuery,
} from "./factory-fields";
import { Dialog } from "@lictory/ui/dialog";
import { codingTools } from "@lictory/machine-protocol/profiles";
import { ModelForm } from "./model-form";
import { protocolText } from "./protocol-text";
import { tr, trc, trServer } from "@lictory/core/i18n/text";

export function OrganizationModels() {
  const query = useSettingsQuery<{ connections: ModelConnectionView[] }>(
    "listModelConnections",
  );
  const { organization, isAdmin, directory } = useWorkspace();
  const { factory } = organization.parts;
  const user = useSessionUser();
  const [adding, setAdding] = useState(false);
  const needsModel = organization.parts.work && !directory.ai.connected;
  const plan = useSearchParams().get("plan");
  // The plan somebody came to sign in to comes first, then what can serve
  // Work & Spaces while it has no model.
  const rank = (c: ModelConnectionView) =>
    c.id === plan ? 2 : needsModel && isAdmin && c.canServeWork ? 1 : 0;
  const connections = query.data?.connections.toSorted(
    (a, b) => rank(b) - rank(a),
  );
  const suitable = connections?.filter((c) => c.canServeWork) ?? [];
  return (
    <SettingsSection
      id="model-connections"
      icon={<KeyRound />}
      title={tr("Model connections")}
      description={
        !factory
          ? tr("Litto, reviews and summaries use the model you choose here.")
          : organization.parts.work
            ? tr(
                "Shared API keys can serve both Lictory and agents on machines.",
              )
            : tr("What agents on machines think with. Lictory keeps the keys.")
      }
      action={
        <Button
          variant={
            needsModel && isAdmin && suitable.length ? "secondary" : "primary"
          }
          onClick={() => setAdding(true)}
        >
          <Plus aria-hidden className="size-3.5" />
          {tr("Connect a model")}
        </Button>
      }
    >
      {needsModel && connections && (
        <div className="space-y-2 border-b px-5 py-4 text-[13px]">
          <p className="font-medium">
            {tr("Choose a model for Work & Spaces")}
          </p>
          <p className="text-muted-foreground">
            {!isAdmin
              ? tr(
                  "Ask an organization administrator to choose a shared model.",
                )
              : suitable.length === 1
                ? factory
                  ? tr(
                      "You can use {name} for Litto, reviews and agents in Lictory.",
                      { name: suitable[0]!.name },
                    )
                  : tr("You can use {name} for Litto and reviews.", {
                      name: suitable[0]!.name,
                    })
                : suitable.length
                  ? factory
                    ? tr(
                        "Choose a shared connection below for Litto, reviews and agents in Lictory.",
                      )
                    : tr(
                        "Choose a shared connection below for Litto and reviews.",
                      )
                  : factory
                    ? tr(
                        "Connect a provider key for the organization. Personal keys and coding plans can’t be shared with Litto.",
                      )
                    : tr("Connect a provider key for the organization.")}
          </p>
          {user.instanceAdmin && !suitable.length && (
            <Button
              variant="secondary"
              render={<Link href={paths.admin("ai")} />}
            >
              {tr("Set up the installation model")}
            </Button>
          )}
        </div>
      )}
      {!connections ? (
        <QueryState query={query} />
      ) : (
        <SettingsList
          isEmpty={!connections.length}
          empty={
            factory
              ? tr(
                  "No models yet. Connect one to give an agent its first task.",
                )
              : tr("No models yet.")
          }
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
  const { organization, userId, isAdmin, directory } = useWorkspace();
  const [choosing, setChoosing] = useState(false);
  const [model, setModel] = useState(c.workModel ?? c.models[0]?.id ?? "");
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
        toast({
          type: "success",
          title: tr("{name} answered", { name: c.name }),
        });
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
            {c.installation ? (
              organization.parts.factory && (
                <StatusChip tone={c.enabled ? "success" : "neutral"}>
                  {c.enabled
                    ? tr("Available on machines")
                    : tr("In Lictory only")}
                </StatusChip>
              )
            ) : !c.enabled ? (
              <StatusChip>{trc("feminine", "Off")}</StatusChip>
            ) : c.problem ? (
              <StatusChip tone="danger" icon={<CircleAlert />}>
                {tr("Needs attention")}
              </StatusChip>
            ) : c.signIns && !signedIn ? (
              <StatusChip tone="attention">{tr("Sign in needed")}</StatusChip>
            ) : c.checkedAt || signedIn ? (
              <StatusChip tone="success" icon={<Check />}>
                {signedIn ? tr("Signed in") : trc("feminine", "Connected")}
              </StatusChip>
            ) : null}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {[
              c.installation
                ? tr("Provided by this installation")
                : c.owner
                  ? c.owner.id === userId
                    ? tr("Personal · Only you")
                    : tr("Personal · {name}", { name: c.owner.name })
                  : tr("Organization"),
              c.providerLabel &&
                c.providerLabel !== c.name &&
                protocolText(c.providerLabel),
            ]
              .filter(Boolean)
              .join(" · ")}
            {c.checkedAt && (
              <span title={absoluteTime(c.checkedAt)}>
                {" · "}
                {tr("Checked {time}", { time: relativeTime(c.checkedAt) })}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center">
          {c.steps.includes("check") && (
            <Button
              size="sm"
              variant="ghost"
              title={tr("The provider may bill one word")}
              disabled={checking}
              onClick={check}
            >
              {checking ? tr("Checking…") : tr("Check")}
            </Button>
          )}
          {c.steps.includes("change") && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setEditing(true)}
            >
              {tr("Edit")}
            </Button>
          )}
          {c.steps.includes("remove") && (
            <Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>
              {tr("Remove")}
            </Button>
          )}
        </div>
      </div>
      <InlineError>
        {error ?? (c.problem ? trServer(c.problem) : undefined)}
      </InlineError>
      {organization.parts.work && c.workModel && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <Check className="size-3.5" aria-hidden />
          <span>{tr("Used by Litto and Work & Spaces")}</span>
          <span className="text-muted-foreground">{c.workModel}</span>
        </div>
      )}
      {organization.parts.work &&
        isAdmin &&
        c.canServeWork &&
        (!c.workModel || c.models.length > 1) && (
          <Button
            size="sm"
            variant={directory.ai.connected ? "secondary" : "primary"}
            onClick={() => {
              setModel(c.workModel ?? c.models[0]?.id ?? "");
              setChoosing(true);
            }}
          >
            {c.workModel
              ? tr("Change model for Work & Spaces")
              : tr("Use for Litto and Work & Spaces")}
          </Button>
        )}
      {choosing && (
        <SettingsDialog
          title={tr("Choose a model for Work & Spaces")}
          action={tr("Use model")}
          onClose={() => setChoosing(false)}
          save={async () => {
            await callCapability("chooseWorkModel", { ...ids, model });
            setChoosing(false);
            reload();
          }}
        >
          <p>
            {organization.parts.factory
              ? tr(
                  "Litto, reviews, summaries and agents in Lictory will send requests to {name}.",
                  { name: c.name },
                )
              : tr(
                  "Litto, reviews and summaries will send requests to {name}.",
                  { name: c.name },
                )}
          </p>
          <Choice
            label={tr("Model")}
            value={model}
            options={c.models.map((m) => ({
              value: m.id,
              label: m.label ?? m.id,
            }))}
            onChange={setModel}
          />
        </SettingsDialog>
      )}
      {c.models.length > 0 && (
        <details>
          <summary className="cursor-pointer rounded-sm text-xs font-medium focus-ring outline-none">
            {tr(
              {
                one: "{count} model · {label} by default",
                other: "{count} models · {label} by default",
              },
              {
                count: c.models.length,
                label: c.models[0]!.label ?? c.models[0]!.id,
              },
            )}
          </summary>
          <p className="my-2 text-xs text-muted-foreground">
            {tr("Input and output per million tokens")}
          </p>
          {c.models.map((model) => (
            <div
              key={model.id}
              className="flex flex-wrap justify-between gap-x-3 py-1 text-xs"
            >
              <span>{model.label ?? model.id}</span>
              {model.price ? (
                <span className="tabular-nums">
                  {tr("${input} in · ${output} out", {
                    input: model.price.input,
                    output: model.price.output,
                  })}
                </span>
              ) : (
                <span className="text-warning">{tr("Price unknown")}</span>
              )}
            </div>
          ))}
        </details>
      )}
      {organization.parts.factory && c.signIns && (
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
          title={tr("Remove {name}?", { name: c.name })}
          danger
          action={tr("Remove")}
          disabled={blocked}
          onClose={() => setRemoving(false)}
          save={async () => {
            await callCapability("removeModelConnection", ids);
            setRemoving(false);
            reload();
          }}
        >
          <p>
            {c.signIns
              ? tr(
                  "Tasks using this connection lose model access immediately. The plan signs out on every machine. Past spend stays in reports.",
                )
              : tr(
                  "Tasks using this connection lose model access immediately. Lictory forgets the key. Past spend stays in reports.",
                )}
          </p>
          {c.agents.length > 0 && (
            <div>
              {blocked
                ? tr("Choose a different connection for these agents first.")
                : tr("These agents will lose this connection.")}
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
        title: tr("Could not start sign-in"),
        description: message(error),
      });
    } finally {
      setStarting(false);
    }
  }
  const [leaving, setLeaving] = useState<PlanSignInView>();
  const states = {
    none: tr("Not signed in"),
    checking: tr("Checking"),
    signed_in: tr("Signed in"),
    ended: tr("Sign-in ended"),
  };
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-medium">
          <Monitor aria-hidden className="size-3.5" />
          {tr("Machines")}
        </span>
        <Button size="sm" variant="ghost" onClick={reload}>
          <RefreshCw aria-hidden className="size-3" />
          {tr("Refresh")}
        </Button>
      </div>
      {!machines.length && (
        <p className="py-1 text-xs text-muted-foreground">
          {connection.settings ? (
            <Link
              className="rounded-sm underline underline-offset-2 focus-ring outline-none"
              href={factoryPaths.machines(organization.slug)}
            >
              {tr("Connect a machine with this coding tool.")}
            </Link>
          ) : (
            tr("No machines signed in.")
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
                {m.leaving ? tr("Signing out") : states[m.state]}
                {m.account && " · " + m.account}
                {m.until &&
                  " · " + tr("Until {time}", { time: absoluteTime(m.until) })}
              </div>
              {m.problem && (
                <p className="text-xs text-warning">{trServer(m.problem)}</p>
              )}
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
                  {tr("Sign in")}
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
                  {tr("Sign out")}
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
            label={tr("Or run on the machine")}
            copyLabel={tr("Copy sign-in command")}
          >
            {"sudo lictory-machine sign-in " +
              (/^[a-zA-Z0-9 ._-]+$/.test(connection.name)
                ? "'" + connection.name + "'"
                : connection.id)}
          </CommandBlock>
        )}
      {terminal && connection.codingTool && (
        <Dialog
          title={tr("Sign in to {connection} on {machine}", {
            connection: connection.name,
            machine: terminal.machine,
          })}
          description={tr(
            "Follow the coding tool’s instructions. The login stays on this machine.",
          )}
          onClose={() => {
            setTerminal(undefined);
            reload();
          }}
          width="max-w-3xl"
        >
          <Suspense
            fallback={<p className="text-sm">{tr("Opening the terminal…")}</p>}
          >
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
                    title: tr("Sign-in failed"),
                    description: problem,
                  });
                else
                  toast({
                    type: "success",
                    title: account
                      ? tr("Signed in as {account}", { account })
                      : tr("Signed in on {machine}", {
                          machine: terminal.machine,
                        }),
                  });
              }}
            />
          </Suspense>
        </Dialog>
      )}
      {leaving && (
        <SettingsDialog
          title={tr("Sign out on {machine}?", { machine: leaving.machine })}
          action={tr("Sign out")}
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
          {tr(
            "This machine will forget the login. New tasks using {connection} need a signed-in machine.",
            { connection: connection.name },
          )}
        </SettingsDialog>
      )}
    </div>
  );
}
