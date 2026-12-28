import { useEffect, useState } from "react";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  partIds,
  partNames,
  type OrganizationParts,
  type Part,
} from "@lictory/core/contracts/parts";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { Switch } from "@lictory/ui/switch";
import { Link, useRouter } from "@lictory/platform/lib/navigation";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { partDetails } from "@lictory/platform/components/workspace/part-choice";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useCommand } from "./project-shared";
import { InlineError } from "@lictory/platform/components/workspace/settings-section";
import { errorText, msg, tr, type Message } from "@lictory/core/i18n/text";

const message = (error: unknown) => errorText(error, String(error));

// Which parts of Lictory the organization uses (docs/internals/parts.md).
// Turning one on is instant; turning one off asks first, because it goes
// away for everyone.
export function OrganizationPartsSettings() {
  const { organization, isAdmin, projects } = useWorkspace();
  const { run, error: projectError } = useCommand();
  const { parts } = organization;
  const router = useRouter();
  const [turningOff, setTurningOff] = useState<Part>();
  const [error, setError] = useState<string>();
  // The switch follows my click before the change is synchronized here.
  const [chosen, setChosen] = useState<OrganizationParts>();
  const shown = chosen ?? parts;
  if (chosen && partIds.every((part) => chosen[part] === parts[part]))
    setChosen(undefined);
  const save = async (next: OrganizationParts) => {
    setError(undefined);
    setChosen(next);
    try {
      const { needsModel } = await callCapability<{ needsModel: boolean }>(
        "setOrganizationParts",
        {
          organizationId: organization.id,
          ...next,
        },
      );
      if (needsModel && next.work && !parts.work)
        router.push(paths.settings(organization.slug, "models"));
    } catch (e) {
      setChosen(undefined);
      throw e;
    }
  };
  return (
    <section
      aria-labelledby="organization-parts"
      data-organization-parts
      className="mt-6 border-t pt-5"
    >
      <h3 id="organization-parts" className="text-[13px] font-medium">
        {tr("What this organization uses")}
      </h3>
      <ul className="mt-3 divide-y divide-border/70 rounded-xl shadow-(--shadow-border)">
        {partIds.map((part) => {
          if (!isAdmin && !shown[part]) return null;
          const last =
            shown[part] && partIds.every((p) => p === part || !shown[p]);
          return (
            <li key={part} className="flex items-center gap-3.5 px-4 py-3.5">
              <span
                aria-hidden
                className="text-muted-foreground [&_svg]:size-4"
              >
                {partDetails[part].icon}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium">{tr(partNames[part])}</p>
                <p
                  id={`uses-${part}`}
                  className="mt-0.5 text-xs leading-5 text-muted-foreground"
                >
                  {tr(partDetails[part].sentence)}
                </p>
              </div>
              {isAdmin ? (
                <Switch
                  aria-label={tr(partNames[part])}
                  aria-describedby={`uses-${part}`}
                  title={last ? tr("Keep at least one part on") : undefined}
                  checked={shown[part]}
                  disabled={last || !!chosen}
                  onCheckedChange={(on) => {
                    if (!on) return setTurningOff(part);
                    save({ ...parts, [part]: true }).catch((e: unknown) =>
                      setError(message(e)),
                    );
                  }}
                />
              ) : (
                <span className="text-xs text-muted-foreground">
                  {shown[part] ? tr("On") : tr("Off")}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <InlineError>{error}</InlineError>
      {isAdmin &&
        parts.work &&
        projects
          .filter(
            (p) =>
              !p.archivedAt &&
              p.readinessPolicy === "off" &&
              p.estimateScale === "none",
          )
          .map((p) => (
            <div
              key={p.id}
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/50 p-4 text-[13px]"
            >
              <div className="min-w-0 flex-1 basis-52">
                <p className="font-medium">
                  {tr("Planning for {name}", { name: p.name })}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {tr(
                    "Estimates and readiness checks are off. Use story points and warn when work starts before a specification is ready?",
                  )}
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  void run({
                    type: "updateProject",
                    projectId: p.id,
                    readinessPolicy: "warn",
                    estimateScale: "fibonacci",
                  })
                }
              >
                {tr("Use defaults")}
              </Button>
            </div>
          ))}
      <InlineError>{projectError}</InlineError>
      {turningOff && (
        <TurnOffDialog
          part={turningOff}
          onClose={() => setTurningOff(undefined)}
          onTurnOff={() => save({ ...parts, [turningOff]: false })}
        />
      )}
    </section>
  );
}

const goes: Record<Part, Message> = {
  work: msg(
    "Proposals, reviews, planning, spaces, messages and Litto disappear for everyone. Tasks and boards stay.",
  ),
  factory: msg(
    "Agents, machines and code changes disappear for everyone. Automation pauses. Work items and boards stay.",
  ),
};

function TurnOffDialog({
  part,
  onClose,
  onTurnOff,
}: {
  part: Part;
  onClose: () => void;
  onTurnOff: () => Promise<void>;
}) {
  const { organization } = useWorkspace();
  // Agents still at work are said first; the server refuses while they are.
  const [working, setWorking] = useState<number | undefined>(
    part === "factory" ? undefined : 0,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (part !== "factory") return;
    let live = true;
    callCapability<{ sessions: number }>("getFactoryWorkInProgress", {
      organizationId: organization.id,
    })
      .then(({ sessions }) => live && setWorking(sessions))
      .catch((e: unknown) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [part, organization.id]);
  const name = tr(partNames[part]);
  if (working)
    return (
      <Dialog
        title={tr("{name} is still working", { name })}
        onClose={onClose}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              {tr("Close")}
            </Button>
            <Button
              render={
                <Link
                  href={factoryPaths.sessions(organization.slug)}
                  onClick={onClose}
                />
              }
            >
              {tr("See what is running")}
            </Button>
          </>
        }
      >
        <p className="text-[13px] leading-5 text-muted-foreground">
          {tr(
            {
              one: "{count} agent task is queued, working or waiting. Let it finish or cancel it, then turn the Factory off.",
              other:
                "{count} agent tasks are queued, working or waiting. Let them finish or cancel them, then turn the Factory off.",
            },
            { count: working },
          )}
        </p>
      </Dialog>
    );
  return (
    <Dialog
      title={tr("Turn off {name}?", { name })}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            disabled={pending || working === undefined}
            onClick={async () => {
              setPending(true);
              setError(undefined);
              try {
                await onTurnOff();
                onClose();
              } catch (e) {
                setError(message(e));
                setPending(false);
              }
            }}
          >
            {pending ? tr("Turning off…") : tr("Turn off")}
          </Button>
        </>
      }
    >
      <p className="text-[13px] leading-5 text-muted-foreground">
        {tr(goes[part])}{" "}
        {tr("Nothing is deleted. Turn it back on to see the saved work.")}
      </p>
      <InlineError>{error}</InlineError>
    </Dialog>
  );
}
