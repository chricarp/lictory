import { paths } from "@lictory/core/lib/paths";

// The first run of a factory, derived from data: each step is done when the
// organization has what it sets up, so the checklist needs no state of its
// own, never lies about progress, and leaves Home once everything exists.

export type SetupFacts = {
  // The project new work goes to (the first active one), if any.
  project: { key: string } | null;
  // Work items in the organization, archived or not.
  workItems: number;
  codeConnections: readonly { status: string }[];
  runners: readonly {
    lastSeenAt: string | null;
    revokedAt: string | null;
    // Lictory's own runner for hosted agents: not a machine anyone connected.
    hosted?: boolean;
  }[];
  agents: readonly { archivedAt: string | null }[];
  channels: readonly { kind: string; archivedAt: number | string | null }[];
  // People in the organization, including me.
  members: number;
  // Invitations sent and not yet accepted.
  invited: number;
};

export type SetupStepId = "agent" | "proposal" | "team" | "code" | "channel";

export type SetupStep = {
  id: SetupStepId;
  title: string;
  detail: string;
  done: boolean;
  // Said even once done, when done does not tell the whole story.
  note?: string;
  // What to do next, when the person may do it.
  action: { label: string; href: string } | null;
};

export function setupSteps(
  facts: SetupFacts,
  org: string,
  isAdmin: boolean,
): { steps: SetupStep[]; done: number; complete: boolean } {
  const codeHost = facts.codeConnections.some((c) => c.status === "active");
  // Connected at least once: a laptop that sleeps stays set up. Lictory's
  // own runner for hosted agents is no machine.
  const machine = facts.runners.some(
    (r) => !r.hosted && !r.revokedAt && r.lastSeenAt !== null,
  );
  const steps: SetupStep[] = [
    {
      // An agent that works in Lictory needs no setup, so the factory's
      // first win comes first. Coding agents also need a runner, which the
      // code host step points to once code is connected.
      id: "agent",
      title: "Hire your first agent",
      detail: "Triager, planner, scribe… no setup",
      done: facts.agents.some((a) => !a.archivedAt),
      action: {
        label: "New agent",
        href: paths.factory(org) + "/agents?new=1",
      },
    },
    {
      // The product's core loop: the factory builds what a reviewed
      // specification says.
      id: "proposal",
      title: "Write a first proposal",
      detail: "Agents build the approved revision",
      done: facts.workItems > 0,
      action: facts.project
        ? {
            label: "New proposal",
            href: paths.proposals(org, facts.project.key),
          }
        : null,
    },
    {
      id: "team",
      title: "Invite your team",
      detail: "Product, engineering and QA",
      // Inviting is the step; joining is the invitee's.
      done: facts.members > 1 || facts.invited > 0,
      ...(facts.members === 1 &&
        facts.invited > 0 && {
          note: `${facts.invited} invited, not joined yet`,
        }),
      action: isAdmin
        ? { label: "Invite", href: paths.settings(org, "members") }
        : null,
    },
    {
      id: "code",
      title: "Connect a code host",
      detail: "So agents can open pull requests",
      done: codeHost,
      // Optional, so it never holds the checklist open: said once code is
      // connected, with the way to add one.
      ...(codeHost &&
        !machine && { note: "Add a runner so agents can change code" }),
      action: codeHost
        ? machine
          ? null
          : { label: "Add runner", href: paths.factory(org) + "/runners" }
        : isAdmin
          ? { label: "Connect", href: paths.settings(org, "code") }
          : null,
    },
    {
      id: "channel",
      title: "Start a channel",
      detail: "Where the team and its agents talk",
      done: facts.channels.some((c) => c.kind !== "direct" && !c.archivedAt),
      action: { label: "New channel", href: paths.channels(org) },
    },
  ];
  const done = steps.filter((s) => s.done).length;
  return { steps, done, complete: done === steps.length };
}
