import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { boundInput } from "@lictory/core/capabilities/agent";
import type {
  AnyCapability,
  CapabilityContext,
  Principal,
} from "@lictory/core/capabilities/core";
import { toCapabilityError } from "@lictory/core/capabilities/errors";
import { capabilitiesFor, invoke } from "@lictory/core/capabilities/registry";
import {
  ASK_PERSON,
  FINISH,
  LOAD_TOOLS,
  runEvents,
  type LogEvent,
} from "@lictory/core/factory/hosted/conversation";

// A hosted agent's tools: every capability its principal may call (the
// session's agent, owner ∩ scope, as for its session token over MCP, so a
// person's decisions and browser-only operations are never among them and
// new capabilities appear by themselves), plus the session's own.
// No tool executes inside the model call: the executor records each call in
// the session's log first, then runs it (docs/internals/factory.md#hosted-sessions).

// Results are recorded in the log, which bounds an event; the model reads
// exactly what was recorded, so a resumed session sees the same thing.
const MAX_RESULT = 10_000;

export const askPersonInput = z.object({
  question: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe("One clear question, in a sentence."),
  why: z
    .string()
    .max(2000)
    .optional()
    .describe("What you need the answer for, and what you found so far."),
});
export const finishInput = z.object({
  summary: z
    .string()
    .trim()
    .min(1)
    .max(12_000)
    .describe("What you did and what remains, in a few sentences."),
});

// Tools a hosted agent rarely needs, by family. Each model step carries
// every tool's schema, so these stay out of the steps until the agent loads
// their family with load_tools (for a write agent, about half of its
// tools). Every other capability, new ones included, is in every step.
// Loading changes what the model is shown, never what the agent may do.
export const toolFamilies = {
  administration: {
    description:
      "organization setup: projects and their members, teams, disciplines, work item types, statuses, branding, code host and Slack connections",
    tools: [
      "createProject",
      "updateProject",
      "archiveProject",
      "setProjectMember",
      "setProjectType",
      "createTeam",
      "updateTeam",
      "setTeamMembership",
      "createDiscipline",
      "updateDiscipline",
      "setDisciplineMember",
      "createType",
      "updateType",
      "createStatus",
      "updateStatus",
      "archiveStatus",
      "setOrganizationLogo",
      "removeOrganizationLogo",
      "setOrganizationBrandColor",
      "getAdministratorHealth",
      "listCodeHostRepositories",
      "linkCodeRepository",
      "unlinkCodeRepository",
      "syncCodeRepository",
      "setDefaultCodeRepository",
      "disconnectCodeHost",
      "setCodeHostLogin",
      "getSlackConnection",
      "listSlackChannels",
      "unlinkSlackChannel",
      "retrySlackMessage",
    ],
  },
  planning: {
    description: "iterations, milestones, insights and iteration reports",
    tools: [
      "listMilestones",
      "createMilestone",
      "updateMilestone",
      "createIteration",
      "updateIteration",
      "startIteration",
      "completeIteration",
      "getIterationReport",
      "getInsights",
    ],
  },
  pages: {
    description:
      "managing Spaces and their pages beyond proposePageChange: page branches, commits, pull requests, reviews, discussions, moving and archiving",
    tools: [
      "createSpace",
      "updateSpace",
      "setSpaceAccessMode",
      "setSpaceGrant",
      "archiveSpace",
      "createPage",
      "movePage",
      "archivePage",
      "restorePageCommit",
      "listPageCommits",
      "diffPageCommits",
      "createPageBranch",
      "setPageBranchCollaborator",
      "syncPageBranch",
      "deletePageBranch",
      "createPagePullRequest",
      "updatePagePullRequest",
      "deletePagePullRequest",
      "previewPageMerge",
      "requestPageReview",
      "cancelPageReview",
      "listPageThreads",
      "createPageThread",
      "replyToPageThread",
    ],
  },
  notifications: {
    description:
      "your owner's notifications, watched work items and notification preferences",
    tools: [
      "listNotifications",
      "countUnreadNotifications",
      "markNotificationsRead",
      "archiveNotifications",
      "getNotificationPreferences",
      "setNotificationPreferences",
      "resetNotificationPreferences",
      "setChannelNotificationLevel",
      "getWatching",
      "watchWorkItem",
    ],
  },
  agents: {
    description:
      "other agents' sessions and what they used, runners, responsibilities and the dispatcher",
    tools: [
      "listAgentSessions",
      "getAgentSession",
      "getAgentUsage",
      "listAgentSessionEvents",
      "listAgentApprovalsWaiting",
      "startAgentSession",
      "sendAgentSessionMessage",
      "interruptAgentSession",
      "cancelAgentSession",
      "retryAgentSession",
      "listRunners",
      "listResponsibilities",
      "listResponsibilityFirings",
      "getDispatchState",
      "retryDispatch",
    ],
  },
  intelligence: {
    description: "the organization's Lictory Intelligence context",
    tools: [
      "listIntelligenceContext",
      "getIntelligenceContextHistory",
      "createIntelligenceContext",
      "reviseIntelligenceContext",
      "archiveIntelligenceContext",
    ],
  },
  attachments: {
    description: "file attachments of work items and pages",
    tools: [
      "listAttachments",
      "startAttachmentUpload",
      "finishAttachmentUpload",
      "getAttachmentDownloadUrl",
      "removeAttachment",
    ],
  },
  events: {
    description: "the agent event feed",
    tools: [
      "listEventTypes",
      "listEvents",
      "waitForEvents",
      "getAgentEventPolicy",
    ],
  },
} as const satisfies Record<
  string,
  { description: string; tools: readonly string[] }
>;
export type ToolFamily = keyof typeof toolFamilies;
const familyNames = Object.keys(toolFamilies) as [ToolFamily, ...ToolFamily[]];
const familyOf = new Map<string, ToolFamily>(
  familyNames.flatMap((family) =>
    toolFamilies[family].tools.map((name) => [name, family] as const),
  ),
);

export const loadToolsInput = z.object({
  families: z.array(z.enum(familyNames)).min(1),
});

// The families loaded in the current run: a run's conversation holds its
// own load_tools calls, so a resumed step is shown what the model was.
export function loadedFamilies(events: readonly LogEvent[]) {
  const loaded = new Set<ToolFamily>();
  const run = runEvents(events);
  // A call the model was told failed loaded nothing.
  const failed = new Set(
    run
      .filter((e) => e.type === "tool_result" && e.data.isError === true)
      .map((e) => e.data.callId),
  );
  for (const event of run) {
    if (event.type !== "tool_call" || event.data.name !== LOAD_TOOLS) continue;
    if (failed.has(event.data.callId)) continue;
    const parsed = loadToolsInput.safeParse(event.data.input);
    if (parsed.success)
      for (const family of parsed.data.families) loaded.add(family);
  }
  return loaded;
}

// Whether the model is shown this capability in a step.
export const shownWith =
  (loaded: ReadonlySet<ToolFamily>) => (name: string) => {
    const family = familyOf.get(name);
    return !family || loaded.has(family);
  };

// Families with at least one tool this agent may call.
const openFamilies = (capabilities: ReadonlyMap<string, AnyCapability>) =>
  familyNames.filter((family) =>
    toolFamilies[family].tools.some((name) => capabilities.has(name)),
  );

// load_tools' result: the tools it added, which the next step carries.
export function loadToolsResult(
  capabilities: ReadonlyMap<string, AnyCapability>,
  input: unknown,
) {
  const parsed = loadToolsInput.safeParse(input);
  if (!parsed.success)
    return {
      output: `Name one or more of these families: ${openFamilies(capabilities).join(", ")}.`,
      isError: true,
    };
  const names = parsed.data.families.flatMap((family) =>
    toolFamilies[family].tools.filter((name) => capabilities.has(name)),
  );
  return names.length
    ? {
        output: `Loaded ${names.join(", ")}. Call them from your next step.`,
        isError: false,
      }
    : { output: "None of these tools are open to you.", isError: true };
}

// What the model is told when it calls a tool of a family it has not loaded.
export function notLoaded(name: string) {
  const family = familyOf.get(name);
  return family
    ? `${name} is one of the ${family} tools: call ${LOAD_TOOLS} with that family first.`
    : null;
}

export function hostedCapabilities(principal: Principal) {
  return new Map(
    capabilitiesFor(principal)
      // The session is bound to its organization.
      .filter((c) => c.name !== "listOrganizations")
      .map((c) => [c.name, c] as const),
  );
}

export function hostedTools(
  capabilities: ReadonlyMap<string, AnyCapability>,
  organizationId: string,
  loaded: ReadonlySet<ToolFamily> = new Set(),
): ToolSet {
  const tools: ToolSet = {};
  const shown = shownWith(loaded);
  for (const capability of capabilities.values())
    if (shown(capability.name))
      tools[capability.name] = tool({
        description: capability.description,
        inputSchema: boundInput(capability, {
          organizationId,
          mutationId: true,
        }),
      });
  // Offered while a family with a tool this agent may call is not loaded;
  // naming a loaded one again is harmless.
  const open = openFamilies(capabilities);
  const loadable = open.filter((family) => !loaded.has(family));
  if (loadable.length)
    tools[LOAD_TOOLS] = tool({
      description: `Load more of your tools; they can be called from your next step. Families: ${loadable
        .map((family) => `${family} (${toolFamilies[family].description})`)
        .join("; ")}.`,
      inputSchema: z.object({
        families: z.array(z.enum(open as [string, ...string[]])).min(1),
      }),
    });
  tools[ASK_PERSON] = tool({
    description:
      "Ask the person who started this session (or your owner) a question you cannot answer with your tools, and wait for their answer. Use it for decisions and missing information, not for permission to use a tool.",
    inputSchema: askPersonInput,
  });
  tools[FINISH] = tool({
    description:
      "End the session with a summary of what you did and what remains. Call it once, when the task is done or cannot be done.",
    inputSchema: finishInput,
  });
  return tools;
}

const shapeOf = (capability: AnyCapability) =>
  capability.input instanceof z.ZodObject
    ? (capability.input.shape as Record<string, unknown>)
    : {};

// The input recorded with a call: the model's, plus a retry key for
// commands that take one, so running it again repeats the same mutation.
export function recordedInput(
  capability: AnyCapability | undefined,
  input: unknown,
) {
  const fields =
    input && typeof input === "object" && !Array.isArray(input)
      ? { ...(input as Record<string, unknown>) }
      : {};
  delete fields.organizationId;
  if (capability && "mutationId" in shapeOf(capability))
    fields.mutationId = crypto.randomUUID();
  return fields;
}

// Whether running a call again after its result was lost is safe: a query,
// a command with a retry key, or an idempotent command inside Lictory. As
// in Litto, anything else is never repeated without saying so.
export function replayable(capability: AnyCapability) {
  return (
    capability.kind === "query" ||
    "mutationId" in shapeOf(capability) ||
    (capability.idempotent === true && !capability.external)
  );
}

export async function runCapability(
  ctx: CapabilityContext,
  capability: AnyCapability,
  organizationId: string,
  input: Record<string, unknown>,
) {
  const scoped = "organizationId" in shapeOf(capability);
  let outcome: unknown;
  let isError = false;
  try {
    outcome = {
      ok: true,
      result: await invoke(
        ctx,
        capability.name,
        scoped ? { ...input, organizationId } : input,
      ),
    };
  } catch (error) {
    isError = true;
    outcome = { ok: false, error: toCapabilityError(error).toJSON() };
  }
  return { output: cutResult(JSON.stringify(outcome) ?? "null"), isError };
}

export function cutResult(text: string) {
  return text.length > MAX_RESULT
    ? `${text.slice(0, MAX_RESULT)}… (cut: ${text.length - MAX_RESULT} more characters; narrow the query)`
    : text;
}
