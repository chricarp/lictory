import type { EntityType } from "@lictory/core/contracts/protocol";
import { z } from "zod";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

// The two parts of Lictory an organization uses (docs/internals/parts.md).
// Each is complete alone, at least one is on, and both work on the same
// projects and work items, so turning one on or off never moves data.
//
// - `work`: proposals, specifications, reviews, Spaces, Channels,
//   direct messages and Litto.
// - `factory`: tasks for agents, agents, machines, code changes, automation.
export const partIds = ["work", "factory"] as const;
export type Part = (typeof partIds)[number];

export const partNames: Record<Part, Message> = {
  work: msg("Work & Spaces"),
  factory: msg("Factory"),
};

export const organizationPartsSchema = z
  .object({ work: z.boolean(), factory: z.boolean() })
  .refine((parts) => parts.work || parts.factory, {
    error: () => tr("Keep at least one part on."),
  });
export type OrganizationParts = { work: boolean; factory: boolean };

// An organization that has not chosen uses everything.
export const allParts: OrganizationParts = { work: true, factory: true };

export const partOffMessage = (part: Part) =>
  part === "work"
    ? tr(
        "Work & Spaces is off in this organization. An administrator can turn it on in Organization settings → General.",
      )
    : tr(
        "Factory is off in this organization. An administrator can turn it on in Organization settings → General.",
      );

// The error kind clients recognize, to show the switch instead of a failure.
export const PART_OFF = "part_off";

// Shared queries keep the directory and plain item descriptions. The
// other part's rows must also disappear from these mixed queries.
export const partEntityTypes: Record<Part, EntityType[]> = {
  factory: ["claim", "autonomyPolicy", "definitionOfDone", "doneEvaluation"],
  work: [
    "milestone",
    "readiness",
    "review",
    "prReview",
    "suggestion",
    "suggestionReviewer",
    "suggestionDecision",
    "decision",
    "aiRun",
    "specCommit",
    "specBranch",
    "specDraft",
    "approval",
    "pullRequest",
    "assignment",
    "thread",
    "message",
  ],
};

// Workspace commands that belong to Work & Spaces: writing and reviewing
// specifications, and the conversations beside them. Work items themselves
// (create, update, link, plan) belong to both parts: a Factory task is one.
// Space, channel and page commands are Work & Spaces' as a family
// (`isSpaceCommand`, `isChannelCommand`, `isKnowledgeCommand`).
const workCommands: ReadonlySet<string> = new Set([
  "createDiscipline",
  "updateDiscipline",
  "setDisciplineMember",
  "createMilestone",
  "updateMilestone",
  "createTeam",
  "updateTeam",
  "setTeamMembership",
  "createIteration",
  "updateIteration",
  "startIteration",
  "completeIteration",
  "createType",
  "updateType",
  "saveView",
  "renameView",
  "setViewShared",
  "deleteView",
  "publishReadinessChecks",

  "acceptDeliveryScope",
  "recordDecision",
  "setDecisionArchived",
  "createThread",
  "replyToThread",
  "setThreadState",
  "createBranch",
  "setBranchCollaborator",
  "commitBranch",
  "openSpecificationDraft",
  "commitSpecificationDraft",
  "syncBranch",
  "deleteBranch",
  "createPullRequest",
  "setPullRequestDraft",
  "deletePullRequest",
  "requestPullRequestReview",
  "decidePullRequest",
  "mergePullRequest",
  "revertSpecification",
  "createSuggestion",
  "updateSuggestion",
  "setSuggestionState",
  "setSuggestionReviewer",
  "decideSuggestion",
  "mergeSuggestion",
  "requestReview",
  "cancelReview",
  "decideReview",
  "signOffReadinessCheck",
  "requestAiReview",
  "rerunAiAction",
  "createAiCorrectivePr",
  "applyAiSuggestion",
]);
export const isWorkCommand = (type: string) => workCommands.has(type);
