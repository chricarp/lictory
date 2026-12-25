import type { OrganizationParts } from "@lictory/core/contracts/parts";
import { paths } from "@lictory/core/lib/paths";
import { factoryPaths } from "@lictory/platform/components/factory/paths";

// The first run, derived from data: each step is done when the organization
// has what it sets up, so the checklist needs no state of its own, never
// lies about progress, and leaves Home once everything exists. Its last
// step is the first thing Lictory is good for, not another setting.

export type SetupFacts = {
  parts: OrganizationParts;
  // The project new work goes to (the first active one), if any.
  project: { key: string } | null;
  // Work items in the organization, archived or not.
  workItems: number;
  // Work whose specification somebody reviewed or agreed on.
  reviewed: number;
  // Work that is done, and how much of it had an agreed specification.
  finished: number;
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
  "machine" | "code" | "agent" | "proposal" | "team" | "value";

export type SetupStep = {
  id: SetupStepId;
  title: string;
  // Said only where the title leaves something out.
  detail?: string;
  done: boolean;
  // Said even once done, when done does not tell the whole story.
  note?: string;
  // Where to do it. Null when only an administrator may; absent when an
  // earlier step comes first, or when it is done on Home itself.
  action?: { label: string; href: string } | null;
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
    title: "Connect a machine",
    detail: "A computer or server where agents work",
    done: facts.runners.some(
      (r) => !r.hosted && !r.revokedAt && r.lastSeenAt !== null,
    ),
    action: { label: "Connect", href: factoryPaths.addMachine(org) },
  };
  const code: SetupStep = {
    id: "code",
    title: "Connect a repository",
    detail: "Agents open pull requests there",
    done: codeHost && facts.repositories > 0,
    action: isAdmin
      ? {
          label: codeHost ? "Choose" : "Connect",
          href: paths.settings(org, "code"),
        }
      : null,
  };
  const agent: SetupStep = {
    id: "agent",
    title: "Add an agent",
    detail: "It writes the code and answers your questions",
    done: facts.agents.some((a) => !a.archivedAt && a.kind === "runner"),
    action: {
      label: "Add an agent",
      href: `${factoryPaths.newAgent(org)}&role=developer`,
    },
  };
  const proposal: SetupStep = {
    id: "proposal",
    title: "Write a first proposal",
    done: facts.workItems > 0,
    action: facts.project
      ? {
          label: "New proposal",
          href: paths.proposals(org, facts.project.key),
        }
      : null,
  };
  const team: SetupStep = {
    id: "team",
    title: "Invite your team",
    // Inviting is the step; joining is the invitee's.
    done: facts.members > 1 || facts.invited > 0,
    ...(facts.members === 1 &&
      facts.invited > 0 && {
        note: `${facts.invited} invited, not joined yet`,
      }),
    action: isAdmin
      ? { label: "Invite", href: paths.settings(org, "members") }
      : null,
  };
  const before = factory
    ? work
      ? [proposal, team, machine, code, agent]
      : [machine, code, agent]
    : [proposal, team];
  const prepared = before.every((s) => s.done || s === team);
  const proposals = facts.project
    ? {
        label: "Open proposals",
        href: paths.proposals(org, facts.project.key),
      }
    : null;
  const value: SetupStep = !factory
    ? {
        id: "value",
        title: "Get a proposal reviewed",
        detail: "Ask for a review on its page",
        done: facts.reviewed > 0,
        ...(prepared && { action: proposals }),
      }
    : work
      ? {
          id: "value",
          title: "Have an agent build an approved specification",
          detail: "You approve its change",
          done: facts.built > 0,
          ...(prepared && { action: proposals }),
        }
      : {
          id: "value",
          title: "Approve an agent’s first change",
          detail: prepared
            ? "Write a task above, then review the change"
            : "Give it a task, then review what it did",
          done: facts.finished > 0,
        };
  const steps = [...before, value];
  const done = steps.filter((s) => s.done).length;
  return { steps, done, complete: done === steps.length };
}
