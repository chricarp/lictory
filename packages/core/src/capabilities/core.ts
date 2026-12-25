import type { VerifiedMembership } from "@lictory/core/domain/agent-reads";
import { z } from "zod";
import type { OrganizationParts, Part } from "@lictory/core/contracts/parts";
import type * as s from "@lictory/core/db/schema";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { CodeHostProviders } from "@lictory/core/code/registry";
import type { ObjectStorage } from "@lictory/core/storage/s3";
import type { ProposalDrafter } from "@lictory/core/ai/intake";
import type { AgentScope } from "@lictory/core/factory/authority";

// The shared application layer.
//
// A capability is one business operation a person can perform, defined once:
// a name, a description written for both people and agents, a validated input
// schema, and a `run` that calls the domain services. The web UI, the MCP
// server and the embedded Lictory agent all invoke capabilities through
// `invoke` (registry.ts), so they share validation, authorization, error
// semantics and side effects. Capabilities never trust identifiers from the
// caller: the principal comes from authentication and the domain services
// re-check organization membership and roles inside their transactions.

export type Database = PostgresJsDatabase<typeof s>;

// Where a call came from. `web` is the signed-in browser; `mcp` an external
// agent holding a personal access token; `agent` the embedded Lictory agent
// acting for the signed-in user.
export const surfaces = ["web", "mcp", "agent"] as const;
export type Surface = (typeof surfaces)[number];
export const everywhere: readonly Surface[] = surfaces;
// Personal credentials and secrets stay with the signed-in person. A web-only
// capability must say why (`humanOnly`) so agents can explain the boundary.
export const webOnly: readonly Surface[] = ["web"];

// Why an operation stays with the person in the browser. Agents read these
// through listHumanOnlyOperations; see human-only.ts.
export const humanOnlyReasons = {
  credentials:
    "Credentials and secrets never pass through an agent's transcript, and agents cannot mint credentials for themselves.",
  account:
    "Account identity and security (sign-in, password, email, sessions, connected accounts, handle, profile) belong to the signed-in person.",
  membership:
    "People decide who belongs to an organization and who administers it.",
  conversation:
    "Litto conversations are managed in the chat where they happen; external agents keep their own conversation.",
  browser:
    "Browser state rather than a business operation; agents have their own way to read the same facts.",
  audit:
    "The audit log is reviewed by organization administrators themselves; agents acting for a person do not read or export security records.",
  administration:
    "Instance administration (accounts, instance administrators, organizations) is done by the installation's administrators themselves; agents acting for a person never manage the installation.",
  export:
    "Taking a copy of all of an organization's data is an administrator's own decision; agents do not start or download organization exports.",
  deletion:
    "Deleting an organization, or cancelling its deletion, is its owners' own decision; agents never schedule or cancel it.",
  sharing:
    "What Lictory Intelligence may read from another system (such as Slack messages) is an organization administrator's own decision; agents never widen what they can read.",
  autonomy:
    "How much agents may do by themselves, and the evidence that their work is done, are people's decisions: an agent never changes its own autonomy, its Definition of Done, or signs off its own work.",
  steering:
    "What an agent is told and what it is for are its owner's decision: an agent never changes its own steering, role or home, or another agent's.",
  egress:
    "Where an organization's events may be sent outside Lictory, and which outside systems its agents may reach, are people's decisions: administrators connect systems and owners give them to their agents; agents never widen it.",
  decision:
    "Approving, merging, accepting scope, resolving discussions, and recording decisions are a person's act. An agent proposes and asks; its person decides, and text an agent reads never authorizes it.",
} as const;
export type HumanOnlyReason = keyof typeof humanOnlyReasons;

export type HumanOnly = {
  reason: HumanOnlyReason;
  // Where the person does it, in the browser's words.
  where: string;
  // What an agent can call instead, when something comparable exists.
  alternative?: string;
};

export type Principal = {
  userId: string;
  surface: Surface;
  loginId?: string;
  // Personal access token used by an MCP client.
  tokenId?: string | null;
  // Read tokens may only invoke queries.
  access?: "read" | "write";
  // Client name reported by the agent, for the audit trail.
  client?: string | null;
  // The agent's name: the access token's name for MCP, Litto for the
  // embedded agent. Each token is one named agent acting for its person.
  agentName?: string | null;
  // A Factory agent the token is bound to: the call runs as its owner
  // (`userId`) narrowed by the agent's scope (factory/authority.ts).
  agent?: AgentScope | null;
  // The parts the agent's organization uses, so it is offered only their
  // operations. Absent for people: their token spans organizations.
  parts?: OrganizationParts;
};

// Process-level side effects owned by the hosting runtime (API, tests,
// worker). Capabilities report what happened; the host decides how analytics
// are sent. Background work (AI runs, email, exports) is queued durably in the
// domain transaction and processed by the worker.
export type Effects = {
  track(
    event: string,
    properties?: Record<string, string | number | boolean | null | string[]>,
    deduplicationKey?: string,
  ): void;
  trackFailure(operation: string, error: unknown): void;
};

export const noEffects: Effects = {
  track: () => undefined,
  trackFailure: () => undefined,
};

export type CapabilityContext = {
  db: Database;
  principal: Principal;
  effects: Effects;
  // Object storage for attachments; absent when the host has none configured.
  storage?: () => ObjectStorage;
  // Code host adapters; defaults to the configured hosts.
  codeHostProviders?: CodeHostProviders;
  // Lictory Intelligence adapter for proposal intake; defaults to the
  // configured provider. Tests substitute their own.
  proposalDrafter?: ProposalDrafter;
  // Set by `invoke` for the call it runs: the principal's membership of the
  // call's organization, checked once with its holds (two-factor, scheduled
  // deletion), so readers need not read it again. Never carried across calls.
  membership?: VerifiedMembership;
};

export const errorCategories = [
  "unauthorized",
  "forbidden",
  "unavailable",
  "not_found",
  "validation",
  "conflict",
  "external",
  "server",
] as const;
export type ErrorCategory = (typeof errorCategories)[number];

// The one error shape every surface reports. Messages are written for the
// person (or agent) who can act on them.
export class CapabilityError extends Error {
  constructor(
    readonly category: ErrorCategory,
    message: string,
    readonly details: {
      currentRevisionId?: string;
      issues?: { path: string; message: string }[];
      kind?: string;
      retryable?: boolean;
      status?: number;
    } = {},
  ) {
    super(message);
    this.name = "CapabilityError";
  }
  toJSON() {
    const details = { ...this.details };
    delete details.status;
    return { category: this.category, message: this.message, ...details };
  }
}

export function httpStatus(error: CapabilityError) {
  if (error.details.status) return error.details.status;
  switch (error.category) {
    case "unauthorized":
      return 401;
    case "forbidden":
      return 403;
    case "unavailable":
    case "not_found":
      return 404;
    case "validation":
      return 422;
    case "conflict":
      return 409;
    case "external":
      return error.details.retryable ? 503 : 422;
    case "server":
      return 500;
  }
}

// Kind of operation. Queries never change state; commands may.
export type CapabilityKind = "query" | "command";

export type Capability<I extends z.ZodType = z.ZodType, O = unknown> = {
  name: string;
  title: string;
  description: string;
  kind: CapabilityKind;
  // Surfaces allowed to invoke it. Token and credential management, for
  // example, stays with the signed-in person.
  surfaces: readonly Surface[];
  input: I;
  // Hints for agents (MCP tool annotations).
  destructive?: boolean;
  idempotent?: boolean;
  // Talks to systems outside Lictory (code hosts, Slack, object storage).
  external?: boolean;
  // A command read-only tokens may call too: it changes nothing people
  // work on (an agent asking a person in its own session).
  readTokens?: boolean;
  // Records a human decision (approve, merge, resolve, accept scope). The server
  // refuses it to Factory agents (`Principal.agent`), whatever their token
  // allows, and says where the person decides (`personDecisions` in
  // human-only.ts). A person's own access token may call it when the person
  // asked; the embedded agent asks for confirmation first.
  decision?: boolean;
  // Required when an agent surface (mcp, agent) is excluded: why the operation
  // stays with the person and where they do it.
  humanOnly?: HumanOnly;
  // The part of Lictory it belongs to (docs/internals/parts.md): refused in
  // an organization that has the part off. Absent: both parts use it.
  part?: Part;
  // Another part it cannot work without (a claim's question is a discussion
  // on a specification).
  alsoPart?: Part;
  // An organization scheduled for deletion is locked; "owners" lets its
  // owners still call this (export the data, cancel the deletion).
  whileDeletionScheduled?: "owners";
  run(ctx: CapabilityContext, input: z.output<I>): Promise<O>;
};

export function defineCapability<I extends z.ZodType, O>(
  capability: Capability<I, O>,
): Capability<I, O> {
  return capability;
}

export type AnyCapability = Capability<z.ZodType, unknown>;

export const id = z.string().min(1).max(160);
export const organizationId = id.describe(
  "Organization id (see listOrganizations).",
);
