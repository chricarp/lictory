import { useState } from "react";
import { Sun, Check } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { CodeRepositoryEntity } from "@lictory/core/code/entities";
import type { ModelConnectionView } from "@lictory/core/gateway/connections";
import { runnerCanRun, runnerOnline } from "@lictory/core/factory/entities";
import { paths } from "@lictory/core/lib/paths";
import { categoryOf, identifier } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { toast } from "@lictory/ui/toast";
import { useFactory } from "@lictory/platform/components/factory/store";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { Link, useRouter } from "@lictory/platform/lib/navigation";
import { tr, msg, errorText } from "@lictory/core/i18n/text";

function useAction() {
  const [pending, setPending] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setPending(true);
    try {
      await action();
    } catch (error) {
      toast({
        type: "error",
        title: errorText(error, tr("Try again.")),
      });
    } finally {
      setPending(false);
    }
  };
  return { pending, run };
}

export function TrySample() {
  const { organization } = useWorkspace();
  const { pending, run } = useAction();
  return (
    <Button
      className="max-sm:ml-8 max-sm:basis-[calc(100%-2rem)]"
      size="sm"
      variant="secondary"
      disabled={pending}
      onClick={() =>
        run(async () => {
          await callCapability("createSampleProject", {
            organizationId: organization.id,
          });
        })
      }
    >
      {tr("Try it on a sample project")}
    </Button>
  );
}

const descriptions = [
  msg("One agent fixes the walk planner’s estimate."),
  msg("One agent builds it, another reviews it."),
  msg("Two agents try different designs. You choose."),
];

export function SampleProject({
  repository,
  models,
}: {
  repository: CodeRepositoryEntity;
  models: ModelConnectionView[];
}) {
  const { organization, projects, items, delivery, userId } = useWorkspace();
  const { runners, sessions, agents } = useFactory();
  const { pending, run } = useAction();
  const [removing, setRemoving] = useState(false);
  const router = useRouter();
  const project = projects.find((p) => p.id === repository.projectIds[0]);
  if (!project) return null;
  const tasks = items
    .filter((i) => i.projectId === project.id && i.number <= 3)
    .sort((a, b) => a.number - b.number);
  const organizationId = organization.id;
  const active = sessions.some(
    (s) => s.projectId === project.id && !s.completedAt,
  );
  const ready = runners.filter(
    (r) =>
      runnerOnline(r) &&
      (!r.ownerId || r.ownerId === userId) &&
      r.machine?.state === "active" &&
      !r.machine.refusing,
  );
  const agent = agents.find(
    (a) =>
      a.ownerId === userId &&
      a.access === "write" &&
      a.projectIds?.includes(project.id) &&
      ready.some((r) =>
        runnerCanRun(r, a, { requestedRunnerId: a.defaultRunnerId }),
      ),
  );
  const selected = models.flatMap((c) => {
    if (
      !c.provider ||
      !c.enabled ||
      c.problem ||
      (!c.models.length && !c.signIns)
    )
      return [];
    const codingTool = c.compatibleTools.find((t) =>
      ready.some(
        (r) =>
          r.harnesses.some(
            (h) => h.id === (t === "claude" ? "claude-code" : t),
          ) &&
          (!c.signIns ||
            c.signIns.some(
              (s) =>
                s.runnerId === r.id && s.state === "signed_in" && !s.leaving,
            )),
      ),
    );
    return codingTool
      ? [
          {
            model: {
              codingTool,
              connectionId: c.id,
              id: c.models[0]?.id ?? null,
            },
            label: c.models[0]?.label ?? c.models[0]?.id ?? c.name,
          },
        ]
      : [];
  })[0];
  const configured = agent ?? selected;
  const needsMachine = !ready.length;
  // With a machine ready, the connections there are none it can use.
  const needsModel =
    !needsMachine ||
    !models.some(
      (c) =>
        c.provider &&
        c.enabled &&
        !c.problem &&
        (c.models.length > 0 || c.signIns),
    );
  const model =
    models.flatMap((c) => c.models).find((m) => m.id === agent?.model)?.label ??
    agent?.model ??
    selected?.label;
  const description = (number: number) => {
    const text = descriptions[number - 1];
    return text && tr(text);
  };
  const complete =
    tasks.length === 3 &&
    tasks.every((i) => categoryOf(delivery, i) === "done");
  const connect = (
    <Button
      size="sm"
      variant={complete ? "primary" : "ghost"}
      render={<Link href={paths.settings(organization.slug, "code")} />}
    >
      {tr("Connect your own code")}
    </Button>
  );
  return (
    <section
      aria-label={tr("Daylight sample project")}
      className="rounded-xl bg-card text-[13px] shadow-(--shadow-border)"
    >
      <div className="flex items-start gap-3 px-4 py-4">
        <Sun aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />
        <div className="min-w-0 space-y-1">
          <h2 className="font-semibold">{tr("Daylight · Sample project")}</h2>
          <p className="text-xs leading-5 text-muted-foreground">
            {complete ? (
              tr("All three changes are part of Daylight.")
            ) : configured ? (
              <>
                {!tasks.some(
                  (i) => i.number === 1 && categoryOf(delivery, i) === "done",
                ) && tr("Merge the fix to unlock the other tasks.")}{" "}
                {model
                  ? tr("Runs use {model} on one machine at your usual rates.", {
                      model,
                    })
                  : tr(
                      "Runs use your plan on one machine at your usual rates.",
                    )}
              </>
            ) : needsMachine && needsModel ? (
              tr(
                "Connect a machine and a model to start. Nothing runs until you choose a task.",
              )
            ) : needsMachine ? (
              tr(
                "Connect a machine to start. Nothing runs until you choose a task.",
              )
            ) : (
              tr(
                "Connect a model to start. Nothing runs until you choose a task.",
              )
            )}
          </p>
          {!configured && !complete && (
            <div className="flex flex-wrap gap-2">
              {needsMachine && (
                <Button
                  size="sm"
                  variant="primary"
                  render={
                    <Link href={factoryPaths.addMachine(organization.slug)} />
                  }
                >
                  {tr("Connect a machine")}
                </Button>
              )}
              {needsModel && (
                <Button
                  size="sm"
                  variant={needsMachine ? "secondary" : "primary"}
                  render={
                    <Link href={paths.settings(organization.slug, "models")} />
                  }
                >
                  {tr("Connect a model")}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      <ol className="divide-y border-y">
        {tasks.map((item) => {
          const session =
            sessions.find(
              (s) => s.workItemId === item.id && !s.continuedById,
            ) ?? sessions.find((s) => s.workItemId === item.id);
          const done = categoryOf(delivery, item) === "done";
          const href = paths.item(
            organization.slug,
            project.key,
            identifier(project, item.number),
            new URLSearchParams({
              tab: session?.pullRequestId || done ? "changes" : "activity",
            }),
          );
          const locked =
            item.number > 1 &&
            (!tasks[0] || categoryOf(delivery, tasks[0]) !== "done");
          return (
            <li key={item.id} className="flex items-center gap-3 px-4 py-3">
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-xs">
                {done ? (
                  <Check
                    aria-label={tr("Done")}
                    className="size-3.5 text-success"
                  />
                ) : (
                  item.number
                )}
              </span>
              <div className="min-w-0 flex-1">
                <Link className="font-medium hover:underline" href={href}>
                  {item.title}
                </Link>
                <p className="mt-0.5 text-xs leading-4 text-muted-foreground">
                  {description(item.number)}
                </p>
              </div>
              {session || done ? (
                <Button
                  size="sm"
                  variant={done ? "ghost" : "secondary"}
                  render={<Link href={href} />}
                >
                  {done
                    ? tr("Merged")
                    : session?.pullRequestId
                      ? tr("Review")
                      : tr("Open")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  aria-label={tr("Start {title}", { title: item.title })}
                  disabled={pending || !configured || locked}
                  variant={locked ? "secondary" : "primary"}
                  onClick={() =>
                    run(async () => {
                      const result = await callCapability<{
                        session: { id: string };
                      }>("startSampleTask", {
                        organizationId,
                        workItemId: item.id,
                        ...(agent
                          ? { agentId: agent.id }
                          : { model: selected?.model }),
                      });
                      router.push(href + "&session=" + result.session.id);
                    })
                  }
                >
                  {tr("Start")}
                </Button>
              )}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-2">
        {connect}
        <Button
          size="sm"
          variant="ghost"
          disabled={active || pending}
          title={active ? tr("An agent is still working on it.") : undefined}
          onClick={() => setRemoving(true)}
        >
          {tr("Remove sample")}
        </Button>
      </div>
      {removing && (
        <Dialog
          title={tr("Remove the sample project?")}
          onClose={() => setRemoving(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRemoving(false)}>
                {tr("Cancel")}
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() =>
                  run(async () => {
                    await callCapability("removeSampleProject", {
                      organizationId,
                      projectId: project.id,
                    });
                  })
                }
              >
                {tr("Remove sample")}
              </Button>
            </>
          }
        >
          <p className="text-[13px] leading-5">
            {tr(
              "This deletes its code, its three tasks and their sessions. Usage and audit records stay.",
            )}
          </p>
        </Dialog>
      )}
    </section>
  );
}
