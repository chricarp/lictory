import type { OrganizationParts } from "@lictory/core/contracts/parts";
import { paths } from "@lictory/core/lib/paths";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { tr } from "@lictory/core/i18n/text";

// The first run, derived from data: each step is done when the organization
// has what it sets up, so the checklist needs no state of its own, never
// lies about progress, and leaves Home once everything exists. Its last
// step is the first thing Lictory is good for, not another setting.

export type SetupFacts = {
  parts: OrganizationParts;
  // The project new work goes to (the first active one), if any.
  project: { key: string } | null;
  // Proposals in the organization, archived or not.
  workItems: number;
  // Work whose specification somebody reviewed or agreed on.
  reviewed: number;
  modelConnected: boolean;
  taskStarted: boolean;
  built: number;
  codeConnections: readonly { status: string }[];
  // Repositories a project uses.
  repositories: number;
  runners: readonly {
    lastSeenAt: string | null;
    revokedAt: string | null;
    // Lictory's own runner for hosted agents: not a machine anyone connected.
    hosted?: boolean;
  }[];
  agents: readonly { archivedAt: string | null; kind: string }[];
  // People in the organization, including me.
  members: number;
  // Invitations sent and not yet accepted.
  invited: number;
};

export type SetupStepId =
  "machine" | "code" | "model" | "task" | "proposal" | "team" | "value";

export type SetupStep = {
  id: SetupStepId;
  title: string;
  // Said only where the title leaves something out.
  detail?: string;
  done: boolean;
  // Said even once done, when done does not tell the whole story.
  note?: string;
  // Only an administrator can do it: others do not see it.
  admin?: boolean;
  // Where to do it. Absent when something else comes first.
  action?:
    | { label: string; href: string }
    // Opens the dialog of that name where the person is.
    | { label: string; opens: "task" | "proposal" };
};

export function setupSteps(
  facts: SetupFacts,
  org: string,
  isAdmin: boolean,
): { steps: SetupStep[]; done: number; complete: boolean } {
  const { work, factory } = facts.parts;
  const codeHost = facts.codeConnections.some((c) => c.status === "active");
  // Connected at least once: a laptop that sleeps stays set up. Lictory's
  // own runner for hosted agents is no machine.
  const machine: SetupStep = {
    id: "machine",
    title: tr("Connect a machine"),
    detail: tr("A computer or server where agents work"),
    done: facts.runners.some(
      (r) => !r.hosted && !r.revokedAt && r.lastSeenAt !== null,
    ),
    action: { label: tr("Connect"), href: factoryPaths.addMachine(org) },
  };
  const code: SetupStep = {
    id: "code",
    title: tr("Connect a repository"),
    detail: tr("Agents open pull requests there"),
    done: codeHost && facts.repositories > 0,
    admin: true,
    action: {
      label: codeHost ? tr("Choose") : tr("Connect"),
      href: paths.settings(org, "code"),
    },
  };
  const model: SetupStep = {
    id: "model",
    title: tr("Connect a model"),
    detail: isAdmin
      ? tr("Use a provider key or a coding plan")
      : tr("Connect your own or ask an administrator to share one"),
    done: facts.modelConnected,
    action: { label: tr("Connect"), href: paths.settings(org, "models") },
  };
  const hasAgent = facts.agents.some(
    (a) => !a.archivedAt && a.kind === "runner",
  );
  const task: SetupStep = {
    id: "task",
    title: tr("Start the first task"),
    done: facts.taskStarted,
    detail:
      !isAdmin && !code.done
        ? tr("Once an administrator has connected a repository")
        : hasAgent
          ? tr("Describe the change you want")
          : tr("Add an agent to make the change"),
    ...(code.done &&
      machine.done &&
      model.done && {
        action: hasAgent
          ? { label: tr("New task"), opens: "task" }
          : {
              label: tr("Add an agent"),
              href: factoryPaths.newAgent(org) + "&role=developer&firstTask=1",
            },
      }),
  };
  const proposal: SetupStep = {
    id: "proposal",
    title: tr("Write a first proposal"),
    done: facts.workItems > 0,
    // Projects are an administrator's to create.
    admin: !facts.project,
    ...(facts.project && {
      action: { label: tr("New proposal"), opens: "proposal" },
    }),
  };
  const team: SetupStep = {
    id: "team",
    title: tr("Invite your team"),
    // Inviting is the step; joining is the invitee's.
    done: facts.members > 1 || facts.invited > 0,
    ...(facts.members === 1 &&
      facts.invited > 0 && {
        note: tr("{count} invited, not joined yet", { count: facts.invited }),
      }),
    admin: true,
    action: { label: tr("Invite"), href: paths.settings(org, "members") },
  };
  const before: SetupStep[] = [
    ...(factory ? [code, model, machine, task] : []),
    ...(work ? [proposal, team] : []),
  ];
  const prepared =
    proposal.done &&
    (!factory || (code.done && machine.done && model.done && hasAgent));
  const proposals = facts.project
    ? {
        label: tr("Open proposals"),
        href: paths.proposals(org, facts.project.key),
      }
    : undefined;
  const value: SetupStep = !factory
    ? {
        id: "value",
        title: tr("Get a proposal reviewed"),
        detail: tr("Ask for a review on its page"),
        done: facts.reviewed > 0,
        ...(prepared && { action: proposals }),
      }
    : {
        id: "value",
        title: tr("Have an agent build an approved specification"),
        detail: tr("You approve its change"),
        done: facts.built > 0,
        ...(prepared && { action: proposals }),
      };
  const steps = (work ? [...before, value] : before).filter(
    (step) => isAdmin || !step.admin,
  );
  const done = steps.filter((s) => s.done).length;
  return { steps, done, complete: done === steps.length };
}
