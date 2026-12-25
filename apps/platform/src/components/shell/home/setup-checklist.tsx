import { TrySample } from "./sample-project";
import { useSettingsQuery } from "@lictory/platform/components/settings/factory-fields";
import { useShell } from "@lictory/platform/components/workspace/shell";
import type { ModelConnectionView } from "@lictory/core/gateway/connections";
import { useEffect, useId, useMemo, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { categoryOf } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useFactory } from "@lictory/platform/components/factory/store";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import {
  setupSteps,
  type SetupStep,
} from "@lictory/platform/components/shell/home/setup";

// Where the organization stands on its first run, from its own data. `ready` is false until every source has loaded, so a set-up
// organization never sees the checklist flash.
export function useSetup() {
  const {
    organization,
    directory,
    isAdmin,
    projects,
    items,
    delivery,
    view,
    userId,
  } = useWorkspace();
  const project = projects.find((p) => !p.archivedAt) ?? null;
  const factory = useFactory();
  const code = useCodeHosts();
  const needsModels = organization.parts.factory;
  const models = useSettingsQuery<{ connections: ModelConnectionView[] }>(
    "listModelConnections",
    {},
    needsModels,
  );
  const modelConnected =
    models.data?.connections.some(
      (c) =>
        c.provider &&
        c.enabled &&
        !c.problem &&
        (c.provider === "plan"
          ? c.signedIn
          : !!c.codingTool || c.models.length > 0),
    ) ?? false;
  const alone = directory.members.length <= 1;
  const invited = usePendingInvitations(organization.id, isAdmin && alone);
  const ready =
    view.status !== "hydrating" &&
    factory.complete &&
    code.complete &&
    (!needsModels || !!models.data || !!models.error) &&
    (!isAdmin || !alone || invited !== undefined);
  const result = useMemo(() => {
    // Work an agent took on, and what that work is part of.
    const byId = new Map(items.map((i) => [i.id, i]));
    const worked = new Set<string>();
    for (const session of factory.sessions) {
      let id: string | null | undefined = session.workItemId;
      while (id && !worked.has(id)) {
        worked.add(id);
        id = byId.get(id)?.parentId;
      }
    }
    return setupSteps(
      {
        project: project && { key: project.key },
        parts: organization.parts,
        workItems: items.filter(
          (i) => delivery.types.get(i.typeId)?.hasSpecification,
        ).length,
        reviewed: items.filter(
          (i) =>
            !!i.committedRevisionId ||
            i.reviews.some((r) => r.status === "completed"),
        ).length,
        modelConnected,
        taskStarted: factory.sessions.some(
          (s) => !!s.workItemId && !!s.repositoryId,
        ),
        built: items.filter(
          (i) =>
            worked.has(i.id) &&
            !!i.committedRevisionId &&
            categoryOf(delivery, i) === "done",
        ).length,
        codeConnections: code.connections,
        repositories: code.repositories.filter(
          (r) => r.provider !== "lictory" && r.projectIds.length > 0,
        ).length,
        runners: factory.runners,
        agents: factory.agents.filter((a) => a.ownerId === userId || a.shared),
        members: directory.members.length,
        invited: invited ?? 0,
      },
      organization.slug,
      isAdmin,
    );
  }, [
    code.connections,
    code.repositories,
    factory.runners,
    factory.agents,
    factory.sessions,
    modelConnected,
    userId,
    directory.members.length,
    invited,
    organization.slug,
    organization.parts,
    isAdmin,
    project,
    items,
    delivery,
  ]);
  return {
    ...result,
    ready,
    sample: code.repositories.find((r) => r.provider === "lictory"),
    models: models.data?.connections ?? [],
  };
}

// Invitations are Better Auth records outside synchronized state; while an
// administrator is still alone, Home asks once whether anyone was invited.
function usePendingInvitations(organizationId: string, enabled: boolean) {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void fetch(
      `/api/invitations?organizationId=${encodeURIComponent(organizationId)}`,
    )
      .then((response) => (response.ok ? response.json() : []))
      .then((rows: unknown) => {
        if (current) setCount(Array.isArray(rows) ? rows.length : 0);
      })
      .catch(() => {
        if (current) setCount(0);
      });
    return () => {
      current = false;
    };
  }, [organizationId, enabled]);
  return count;
}

// "Set up Northwind": the steps to its first result, each done when
// its data exists. The next step is the one primary action, unless people
// or agents already wait on this person (`brief`): then only what is left
// shows, quietly, below them.
export function SetupChecklist({
  setup,
  brief = false,
}: {
  setup: ReturnType<typeof setupSteps> & {
    sample?: ReturnType<typeof useSetup>["sample"];
  };
  brief?: boolean;
}) {
  const { organization, isAdmin } = useWorkspace();
  const id = useId();
  const next = setup.steps.find((s) => !s.done && s.action);
  const steps = brief ? setup.steps.filter((s) => !s.done) : setup.steps;
  return (
    <section
      aria-labelledby={id}
      data-setup-checklist
      className="rounded-xl bg-card shadow-(--shadow-border)"
    >
      <div className="flex items-center gap-3 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 id={id} className="text-[13px] font-semibold">
            Set up {organization.name}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {setup.done} of {setup.steps.length} done
          </p>
        </div>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={setup.steps.length}
          aria-valuenow={setup.done}
          className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-muted max-sm:hidden"
        >
          <div
            className="h-full rounded-full bg-success"
            style={{ width: `${(setup.done / setup.steps.length) * 100}%` }}
          />
        </div>
      </div>
      <ol className="divide-y divide-border/70">
        {steps.map((step) => (
          <li
            key={step.id}
            data-setup-step={step.id}
            data-done={step.done || undefined}
            className="flex flex-wrap items-center gap-3 px-4 py-2.5"
          >
            <span
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full",
                step.done
                  ? "bg-success text-white dark:text-background"
                  : "ring-1 ring-foreground/20 ring-inset",
              )}
            >
              {step.done && (
                <Check aria-hidden className="size-3" strokeWidth={3} />
              )}
              <span className="sr-only">{step.done ? "Done:" : "To do:"}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block text-[13px] leading-5",
                  step.done
                    ? "text-muted-foreground line-through decoration-foreground/30"
                    : "font-medium",
                )}
              >
                {step.title}
              </span>
              {step.done &&
                step.note &&
                (step.action && "href" in step.action ? (
                  <Link
                    href={step.action.href}
                    className="block w-fit rounded-sm text-xs leading-4 text-muted-foreground underline underline-offset-2 focus-ring outline-none hover:text-foreground"
                  >
                    {step.note}
                  </Link>
                ) : (
                  <span className="block text-xs leading-4 text-muted-foreground">
                    {step.note}
                  </span>
                ))}
              {!step.done &&
                (step.detail !== undefined || step.action === null) && (
                  <span className="block text-xs leading-4 text-muted-foreground">
                    {[
                      step.detail,
                      step.action === null && "An administrator sets this up",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
            </span>
            {!step.done && step.action && (
              <StepAction
                action={step.action}
                variant={
                  step !== next ? "ghost" : brief ? "secondary" : "primary"
                }
              />
            )}
            {isAdmin &&
              step.id === "code" &&
              step.action &&
              !step.done &&
              !setup.sample && <TrySample />}
          </li>
        ))}
      </ol>
    </section>
  );
}

function StepAction({
  action,
  variant,
}: {
  action: NonNullable<SetupStep["action"]>;
  variant: "primary" | "secondary" | "ghost";
}) {
  const { openNewTask, openCreate } = useShell();
  if ("opens" in action)
    return (
      <Button
        size="sm"
        variant={variant}
        onClick={() =>
          action.opens === "task"
            ? openNewTask()
            : openCreate({ intent: "proposal" })
        }
      >
        {action.label}
      </Button>
    );
  return (
    <Button size="sm" variant={variant} render={<Link href={action.href} />}>
      {action.label}
      {variant === "primary" && <ArrowRight aria-hidden className="size-3.5" />}
    </Button>
  );
}
