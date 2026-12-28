import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import { agentReadable } from "@lictory/core/domain/project-access";
import type { Tx } from "@lictory/core/domain/service";
import {
  harnessOf,
  toolOf,
  type Machine,
} from "@lictory/core/factory/machines/base";
import type { SessionRow } from "@lictory/core/factory/store";
import {
  grantModelAccess,
  type ModelAccess,
  type ModelAccessInput,
} from "@lictory/core/gateway/grant";
import {
  MAX_CREW,
  ways,
  type CrewChoice,
  type Way,
} from "@lictory/machine-protocol/events";
import {
  codingTools,
  type CodingTool,
} from "@lictory/machine-protocol/profiles";
import type { Assignment } from "@lictory/machine-protocol/protocol";
import { tr } from "@lictory/core/i18n/text";

type Agent = typeof s.agent.$inferSelect;
type Lead = Pick<
  Agent,
  "organizationId" | "id" | "kind" | "harness" | "runtimeMode" | "ownerId"
>;
export type CrewInput<C extends CrewChoice = CrewChoice> = {
  way?: Way;
  crew?: C[];
};
const invalid = (why: string) => new DomainError("validation", why);
const idOf = (choice: CrewChoice) =>
  typeof choice === "string"
    ? choice
    : "guest-" +
      createHash("sha256")
        .update(
          JSON.stringify([
            choice.codingTool,
            choice.model,
            choice.connectionId ?? null,
            Object.entries(choice.options ?? {}).sort(),
          ]),
        )
        .digest("hex")
        .slice(0, 20);

// The agents of a crew, as far as `reader` knows them.
async function roster(tx: Tx, lead: Lead, crew: CrewChoice[], reader?: string) {
  const ids = crew.filter((c) => typeof c === "string");
  const found = ids.length
    ? await tx
        .select({ agent: s.agent })
        .from(s.agent)
        .innerJoin(
          s.member,
          and(
            eq(s.member.organizationId, lead.organizationId),
            eq(s.member.userId, s.agent.ownerId),
          ),
        )
        .where(
          and(
            eq(s.agent.organizationId, lead.organizationId),
            inArray(s.agent.id, ids),
            reader ? agentReadable(reader) : undefined,
          ),
        )
    : [];
  return crew.map((choice) => ({
    choice,
    id: idOf(choice),
    agent: found.find((r) => r.agent.id === choice)?.agent,
  }));
}

function leftOut(agent: Agent | undefined, why: string) {
  return tr("{agent} was left out. {why}", {
    agent: agent?.shared ? agent.name : tr("A crew member"),
    why,
  });
}

function problem(
  member: Agent | undefined,
  lead: Lead,
  userId: string,
  projectId: string | null | undefined,
  readOnly: boolean,
) {
  if (!member)
    return tr(
      "Choose an agent in this organization whose owner is still a member.",
    );
  if (
    !member.shared &&
    (member.ownerId !== userId || member.ownerId !== lead.ownerId)
  )
    return tr("This agent is private to its owner. Choose a shared agent.");
  if (member.archivedAt || member.kind !== "runner" || !toolOf(member.harness))
    return tr(
      "{agent} cannot run on a machine. Choose an active coding agent.",
      { agent: member.name },
    );
  if (
    projectId !== undefined &&
    member.projectIds &&
    (!projectId || !member.projectIds.includes(projectId))
  )
    return tr("{agent} cannot work on this project. Choose another agent.", {
      agent: member.name,
    });
  if (
    !readOnly &&
    (member.access === "read" ||
      (lead.runtimeMode === "full-access" &&
        member.runtimeMode !== "full-access"))
  )
    return tr(
      "{agent} has less access than this session. Choose an agent that can work with the lead's permissions.",
      { agent: member.name },
    );
  return null;
}

const needsHelp = (way: Way) => way === "compare" || way === "review";

export async function resolveCrew<C extends CrewChoice>(
  tx: Tx,
  lead: Lead,
  userId: string,
  input: CrewInput<C>,
  projectId?: string | null,
  readOnly = false,
  inherited?: string[],
) {
  const crew = input.crew ?? [];
  const way = input.way ?? (crew.length ? "crew" : "solo");
  if (
    !ways.includes(way) ||
    crew.length > MAX_CREW ||
    new Set(crew.map(idOf)).size !== crew.length ||
    crew.some((c) => c === lead.id)
  )
    throw invalid(
      tr(
        "Choose up to eight different crew members. Leave the lead out of the list.",
      ),
    );
  if (
    (crew.length || way !== "solo") &&
    (lead.kind !== "runner" || !toolOf(lead.harness))
  )
    throw invalid(tr("Choose a lead that runs on a machine."));
  if (projectId === undefined && crew.some((c) => typeof c !== "string"))
    throw invalid(tr("Choose a guest model when starting a task."));
  const omitted = new Map<string, string>();
  for (const { choice, agent } of await roster(tx, lead, crew, userId)) {
    if (typeof choice !== "string") continue;
    const why = problem(agent, lead, userId, projectId, readOnly);
    if (!why) continue;
    if (!inherited) throw invalid(why);
    omitted.set(choice, leftOut(agent, why));
  }
  const available = crew.filter(
    (choice) => typeof choice !== "string" || !omitted.has(choice),
  );
  // Nobody is left for the work that was asked for. It keeps its crew, waits
  // and says why (`grantCrew`), and goes on when one of them can help again.
  if (omitted.size && !available.length && needsHelp(way)) return { crew, way };
  inherited?.push(...omitted.values());
  return {
    crew: available,
    way: omitted.size && !available.length ? ("solo" as const) : way,
  };
}

// A guest has no name of its own: it is called after what it does, the same
// in the briefing, the transcript and the list of solutions.
const ordinals = [
  "Second",
  "Third",
  "Fourth",
  "Fifth",
  "Sixth",
  "Seventh",
  "Eighth",
  "Ninth",
];
export function guestName(way: Way, position: number, taken: Set<string>) {
  if (way === "compare") return `${ordinals[position]} solution`;
  const name = way === "review" ? "Reviewer" : "Crew member";
  let unique = name;
  for (let n = 2; taken.has(unique); n++) unique = `${name} ${n}`;
  taken.add(unique);
  return unique;
}

type Granted = Exclude<ModelAccess, { wait: unknown }>;
export function modelProfile(access: Granted | null) {
  return {
    gateway:
      access && "key" in access
        ? {
            baseUrl: access.baseUrl,
            key: access.key,
            wires: access.wires,
            ...(access.hostsLimited && { hostsLimited: true }),
          }
        : null,
    environment: {},
    ...(access && "signIn" in access && { signIn: access.signIn }),
  };
}
export class CrewWait extends Error {}
export async function grantCrew(
  tx: Tx,
  by: Machine,
  session: SessionRow,
  input: ModelAccessInput,
) {
  const lead = input.agent;
  const members = await roster(
    tx,
    lead,
    session.way === "solo" ? [] : session.crew,
  );
  const scope = {
    mixedOwners: members.some(
      (m) => m.agent && m.agent.ownerId !== lead.ownerId,
    ),
    crewOwnerId: members.length ? lead.ownerId : undefined,
  };
  const access = await grantModelAccess(tx, { ...input, ...scope });
  if ("wait" in access) return { wait: access.wait };
  const plans = new Map<CodingTool, string>();
  if ("signIn" in access)
    plans.set(toolOf(lead.harness)!, access.signIn.connectionId);
  const helpers: Assignment["profile"]["helpers"] = [];
  const disabled: NonNullable<Assignment["profile"]["disabled"]> = [];
  const missing: string[] = [];
  const taken = new Set([
    lead.name,
    ...members.flatMap((m) => (m.agent ? [m.agent.name] : [])),
  ]);
  for (const [position, { choice, id, agent: stored }] of members.entries()) {
    const agent =
      typeof choice === "string"
        ? stored
        : {
            ...lead,
            name: guestName(session.way, position, taken),
            role: "Guest",
            description: "",
            instructions: "",
            harness: harnessOf(choice.codingTool),
            model: choice.model,
            modelConnectionId: choice.connectionId ?? null,
            toolOptions: choice.options ?? {},
          };
    const harness = toolOf(agent?.harness ?? null);
    try {
      const why =
        typeof choice === "string"
          ? problem(
              agent,
              lead,
              input.requestedById,
              session.projectId,
              session.readOnly,
            )
          : null;
      if (why || !agent || !harness)
        throw new CrewWait(why ?? tr("Choose another coding tool."));
      if (!by.report.harnesses.some((h) => h.id === harness))
        throw new CrewWait(
          tr("{machine} does not have {tool}.", {
            machine: by.name,
            tool: codingTools[harness].label,
          }),
        );
      const granted = await tx.transaction(async (inner) => {
        const result = await grantModelAccess(inner, {
          ...input,
          ...scope,
          agent,
          participantId: id,
          planForTool: plans.get(harness),
        });
        if ("wait" in result) throw new CrewWait(result.wait.text);
        return result;
      });
      if ("signIn" in granted) plans.set(harness, granted.signIn.connectionId);
      helpers.push({
        id,
        harness,
        name: agent.name,
        role: agent.role,
        description: agent.description,
        instructions: agent.instructions,
        readOnly: session.readOnly || agent.access === "read",
        model: granted.model,
        options: agent.toolOptions,
        ...modelProfile(granted),
      });
    } catch (error) {
      if (!(error instanceof CrewWait)) throw error;
      missing.push(leftOut(agent, error.message));
      disabled.push({ id, harness: harness ?? toolOf(lead.harness)! });
    }
  }
  if (!helpers.length && needsHelp(session.way))
    throw new CrewWait(
      [
        session.way === "compare"
          ? tr("Comparing solutions needs another agent.")
          : tr("Review needs another agent."),
        ...(missing.length ? missing : [tr("Choose a crew member.")]),
      ].join(" "),
    );
  return { access, helpers, disabled, missing };
}
