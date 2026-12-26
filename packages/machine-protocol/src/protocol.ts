import { z } from "zod";
import { codingTool as harness, modelWires, runtimeModes } from "./profiles";
import { agentCopy, agentOrder } from "./agent-versions";
import { causes } from "./causes";
import { assignedEnvironment } from "./environment";
import {
  memberId,
  ways,
  MAX_CREW,
  nodeEvent,
  eventLimits,
  storable,
  usage,
} from "./events";
import { signInReport } from "./sign-ins";
import { jobDiff, publications } from "./work";

// What a machine and Lictory say to each other. Outbound from the machine only: HTTPS requests with
// its credential, long polls for work and steering, one WebSocket for live workspaces. Every write
// about an attempt carries the lease token of the claim that produced it, so a machine that lost its
// lease can change nothing.
//
// In these messages a `job` is an agent session, an `attempt` one run of it on one machine, and a
// `node` the machine.

/** 1 was the runner this replaces. */
export const NODE_PROTOCOL = 2;
export const NODE_API = "/api/machine/v1";
/** How a machine's own credential begins. It goes to Lictory and nowhere else. */
export const CREDENTIAL_PREFIX = "lmachine_";
/** Begins the trailer that says which session a commit came from. */
export const SESSION_TRAILER = "Lictory-Session: ";
/** Where a session's saved work lies on the code host. The attempt adds its generation and a number. */
export const savedRef = (jobId: string, generation: number, n: number) =>
  `refs/lictory/${jobId}/${generation}/${n}`;
export const memberRef = (sessionId: string, generation: number, id: string) =>
  `refs/lictory/${sessionId}/${generation}/member/${encodeURIComponent(id).replace(/[.~*]/g, (c) => "%" + c.charCodeAt(0).toString(16))}`;
export const HEARTBEAT_SECONDS = 15;
export const LEASE_SECONDS = 90;
export const ONLINE_SECONDS = 45;
export const MAX_POLL_SECONDS = 25;
/** A job that waits for a person this long is saved and gives its slot back. */
export const PARK_SECONDS = 300;

const said = (max: number) => z.string().max(max).transform(storable);

export const isolations = ["container", "process"] as const;
export type Isolation = (typeof isolations)[number];

export const machineReport = z.object({
  protocol: z.literal(NODE_PROTOCOL),
  version: z.string().max(80),
  engineVersion: z.string().max(80),
  hostname: z.string().max(200),
  os: z.string().max(40),
  arch: z.string().max(40),
  cpus: z.number().int().positive(),
  memoryMb: z.number().int().positive(),
  freeMemoryMb: z.number().int().nonnegative(),
  freeDiskMb: z.number().int().nonnegative(),
  slots: z.number().int().min(1).max(128),
  isolation: z.enum(isolations),
  /** Jobs here reach only the hosts somebody named. */
  hostsLimited: z.boolean().optional(),
  /**
   * What jobs can use. A machine names what its image brings. Lictory adds (`installed`) which of the
   * versions in `agents` the next job gets.
   */
  harnesses: z
    .array(
      z.object({
        id: harness,
        version: z.string().max(80).nullable(),
        installed: z.literal(true).optional(),
      }),
    )
    .max(20),
  agents: z.array(agentCopy).max(50).optional(),
  /** The machine may be told to take Lictory's version. */
  updates: z.boolean().optional(),
  /** The version it is on its way to. Lictory writes it too, when it gives the machine its turn. */
  updating: z.string().max(80).nullish(),
  /** A version that did not come up here. The machine went back to the one before. */
  updateFailed: z.string().max(80).nullish(),
});
export type MachineReport = z.infer<typeof machineReport>;

export const enrollRequest = z.object({
  token: z.string().min(20).max(200),
  name: z.string().trim().min(1).max(80),
  machine: machineReport,
});
export const enrollResponse = z.object({
  nodeId: z.string(),
  credential: z.string(),
  organization: z.string(),
  pool: z.string(),
});

export const heartbeatRequest = z.object({
  refusing: z.boolean().optional(),
  machine: machineReport,
  attempts: z
    .array(z.object({ attemptId: z.string(), leaseToken: z.string() }))
    .max(128),
  lastError: z
    .object({ message: said(1000), at: z.iso.datetime() })
    .nullable()
    .default(null),
  /** Every plan this machine is signed in to. Absent: it has not looked yet. */
  signIns: z.array(signInReport).max(1000).optional(),
});
export const heartbeatResponse = z.object({
  /** False: finish what runs and take nothing new. */
  acceptsWork: z.boolean(),
  /** How long this heartbeat keeps its attempts. Absent: `LEASE_SECONDS`. */
  leaseSeconds: z.number().int().positive().optional(),
  attempts: z.array(
    z.object({
      attemptId: z.string(),
      held: z.boolean(),
      park: z.boolean().optional(),
    }),
  ),
  /** It is this machine's turn to take Lictory's version. */
  update: z.object({ version: z.string(), sha256: z.string() }).optional(),
  /** Absent: it installs none. */
  agents: agentOrder.optional(),
  /** Serials of the sign-ins that ended: the machine signs out and forgets them. */
  signedOut: z.array(z.string()).optional(),
});
/** The plans somebody can sign in to on a machine itself. */
export const plansResponse = z.object({
  plans: z.array(z.object({ id: z.string(), name: z.string(), tool: harness })),
});

export const claimRequest = z.object({
  shared: z.boolean().default(false),
  wait: z.number().int().min(0).max(MAX_POLL_SECONDS).default(MAX_POLL_SECONDS),
  freeSlots: z.number().int().min(0).max(128),
});

/** An address of Lictory's own: whole, or a path from `/` on, which the machine puts behind the address it knows. */
const address = z
  .string()
  .regex(/^(?:https?:\/)?\/[^\s]*$/, "Use a path or an http address.");

const assignedAgent = z.object({
  harness,
  model: z.string().nullable(),
  options: z.record(z.string(), z.union([z.string(), z.boolean()])),
  /** Lictory's model gateway for this attempt. Null: the harness signs in by itself. */
  gateway: z
    .object({
      baseUrl: address,
      key: z.string(),
      wires: z.array(z.enum(modelWires)),
      /** It takes no request that lets the provider look something up by itself. */
      hostsLimited: z.boolean().optional(),
    })
    .nullable(),
  /** What the harness itself needs to sign in without the gateway. Reaches the engine, so never anything else. */
  environment: z.record(z.string(), z.string()),
  /** The machine's own sign-in to a plan that it uses. */
  signIn: z.object({ connectionId: z.string(), serial: z.string() }).optional(),
});
export type AssignedAgent = z.infer<typeof assignedAgent>;

const memberTree = z.object({
  id: memberId,
  branch: z.string().min(1).max(400),
  path: z.string().min(1).max(1024),
  ref: z.string().max(400).nullable(),
});
const memberSave = memberTree.extend({ removed: z.literal(true).optional() });
export type MemberTree = z.infer<typeof memberSave>;
export const assignment = z.object({
  attemptId: z.string(),
  leaseToken: z.string(),
  generation: z.number().int().positive(),
  job: z.object({
    /** A review must never checkpoint or publish. The prompt includes the immutable diff. */
    readOnly: z.boolean().optional(),
    /** Refuse a review checkout if the branch has moved. */
    reviewHeadSha: z.string().optional(),
    id: z.string(),
    name: z.string(),
    title: z.string(),
    /** False: `title` is only cut from the task, and the agent gives a better one at the end. */
    named: z.boolean().default(true),
    /** The first message of the engine's thread, complete: project instructions, task, handoff. */
    prompt: z.string(),
    /**
     * What is new since Lictory kept the agents' conversations (`sessionRequest`). Set: the machine may
     * restore them and send only this. Without them it sends `prompt`.
     */
    continuation: z.string().nullable().default(null),
    /** The session those conversations are of, when this one goes on from another. Absent: this one. */
    conversationOf: z.string().optional(),
    /** The agent has nothing left to do: take what was saved and publish it. No engine starts. */
    publishOnly: z.boolean().optional(),
    /** Kept open. A `keep_open` input changes it. */
    interactive: z.boolean(),
    /** After a turn it waits to be told whether it is over: another system decides about it. */
    awaitsVerdict: z.boolean().optional(),
    url: z.string(),
    /** Say in every commit what it came from: job, requester, agent, model. */
    trailers: z.array(z.string()).optional(),
  }),
  repository: z.object({
    /** The same for every attempt on this repository, for the machine's copy of it. `cloneUrl` may differ. */
    key: z.string().optional(),
    cloneUrl: z.string(),
    held: z
      .object({
        head: z
          .string()
          .regex(/^[0-9a-f]{40}$/)
          .nullable(),
        seed: z
          .record(
            z.string().regex(/^[a-zA-Z0-9_-]+(?:[.][a-z]+)+$/),
            z.string(),
          )
          .optional(),
        checkCommand: z.string(),
      })
      .optional(),
    baseBranch: z.string(),
    branch: z.string(),
    fresh: z.boolean().optional(),
    /** Start at this commit of the base branch, not at its newest. */
    baseSha: z
      .string()
      .regex(/^[0-9a-f]{40,64}$/)
      .optional(),
    /** Lictory cannot push here: it keeps the work itself, and people take it as a patch. */
    patchOnly: z.boolean().optional(),
    /** The branch belongs to people: it has to be there, and commits are only added to it. */
    shared: z.boolean().optional(),
    /** Start here instead of the base branch: what an earlier attempt left on the host. */
    resumeRef: z.string().nullable(),
    tasks: z
      .array(
        z.object({
          branch: z.string(),
          head: z.string().regex(/^[0-9a-f]{40,64}$/),
        }),
      )
      .optional(),
    worktrees: z
      .array(
        memberTree.extend({
          name: z.string().nullish(),
          generation: z.number().int().nonnegative(),
          head: z.string().regex(/^[0-9a-f]{40,64}$/),
        }),
      )
      .optional(),
    /** What it has to be. Without a ref Lictory itself has it. */
    resumeSha: z.string().nullable().optional(),
    /** What Lictory last saw on the branch. A person who took it off since then has the say. */
    branchSha: z.string().nullish(),
    setupCommand: z.string().nullable(),
    /** The project's own base branch. Setup that gets secrets runs only on this. Absent: `baseBranch`. */
    setupBranch: z.string().optional(),
  }),
  profile: assignedAgent.extend({
    name: z.string().optional(),
    way: z.enum(ways).optional(),
    /** Its model reads pictures, so those a person gives go with their words, not only as files. */
    pictures: z.boolean().optional(),
    missing: z.array(z.string()).optional(),
    disabled: z.array(z.object({ id: z.string(), harness })).optional(),
    runtimeMode: z.enum(runtimeModes),
    /** Agents it may hand parts of the job to, each with its own way to its model. */
    helpers: z
      .array(
        assignedAgent.extend({
          id: z.string(),
          name: z.string(),
          role: z.string().optional(),
          description: z.string().optional(),
          instructions: z.string().optional(),
          readOnly: z.boolean().optional(),
        }),
      )
      .max(MAX_CREW)
      .default([]),
  }),
  /** Which of the machine's versions the job gets. Those its image brings are not among them. */
  agents: z
    .array(
      z.object({
        id: harness,
        version: z.string(),
        /** No job ended well with it here yet: an agent that cannot even begin ends the job at once. */
        unproven: z.boolean().optional(),
      }),
    )
    .default([]),
  /**
   * Lictory's own tools for the agent, as an MCP server. The token is the session's: it acts for the
   * agent within its scopes, works while this attempt holds its lease, and is the one credential of
   * Lictory's that the agent may see.
   */
  lictory: z
    .object({ mcpUrl: address, token: z.string().min(1) })
    .nullable()
    .default(null),
  /** What the project puts around its repository. Its secrets reach the setup command or the agent, never a log. */
  environment: assignedEnvironment.prefault({}),
  /** Names the values among its secrets and sign-ins, so that a machine knows later whether it is given the same ones. */
  secretIds: z.array(z.string()).default([]),
  /** The project's own list of reachable hosts, inside what the machine allows. Null: no list of its own. */
  allowedHosts: z.array(z.string()).nullable().default(null),
  /** Steering after this sequence belongs to this attempt. */
  inputCursor: z.number().int().nonnegative(),
  deadline: z.iso.datetime(),
  /** The same as a length of time: the machine's clock may be wrong. It runs only while the agent works. */
  maxSeconds: z.number().int().positive(),
  /** Save and give the job back after it waited this long for a person. */
  parkSeconds: z.number().int().positive().default(PARK_SECONDS),
  /** How long a finished agent stays for a person who keeps its workspace open. */
  keepOpenSeconds: z.number().int().positive().default(3600),
});
export type Assignment = z.infer<typeof assignment>;
export const claimResponse = z.object({ assignment: assignment.nullable() });

const commit = z.string().regex(/^[0-9a-f]{40,64}$/);
/** Longer patches and larger bundles do not reach Lictory. */
export const MAX_PATCH = 16 * 2 ** 20;
export const MAX_WORK = 48 * 2 ** 20;
const leased = z.object({ leaseToken: z.string().min(1).max(200) });
export const startRequest = leased.extend({
  resumeSha: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .optional(),
  baseSha: z.string().regex(/^[0-9a-f]{40,64}$/),
  /** What the job's branch held. Null: there was none. */
  branchSha: commit.nullish(),
});
/** A short-lived credential for this repository only. Held by the machine's supervisor, never by the engine. */
export const gitCredentialRequest = leased.extend({
  purpose: z.enum(["read", "publish"]),
});
export const gitCredentialResponse = z
  .object({
    username: z.string(),
    password: z.string(),
    expiresAt: z.iso.datetime().nullable(),
  })
  .nullable();

export const secretsRequest = leased;
/** What the assignment names in `secretIds`, as it is now. A machine keeps no value on its disk. */
export const secretsResponse = z.object({
  secrets: z.array(
    z.object({ id: z.string(), name: z.string(), value: z.string() }),
  ),
});

export const eventsRequest = leased.extend({
  events: z.array(nodeEvent).min(1).max(eventLimits.batch),
  usage: usage.optional(),
});
export const eventsResponse = z.object({
  acked: z.number().int().nonnegative(),
});

export const jobInput = z.discriminatedUnion("kind", [
  z.object({
    seq: z.number().int().positive(),
    kind: z.literal("message"),
    memberId: memberId.optional(),
    text: z.string(),
    from: z.string(),
  }),
  z.object({
    seq: z.number().int().positive(),
    kind: z.literal("interrupt"),
    memberId: memberId.optional(),
  }),
  z.object({ seq: z.number().int().positive(), kind: z.literal("finish") }),
  z.object({
    seq: z.number().int().positive(),
    kind: z.literal("keep_open"),
    open: z.boolean(),
  }),
  /** End the agent now, save its work and release the attempt. */
  z.object({ seq: z.number().int().positive(), kind: z.literal("stop") }),
  z.object({
    seq: z.number().int().positive(),
    kind: z.literal("answer"),
    requestId: z.string(),
    decision: z.enum(["approve", "deny", "answer"]),
    optionIds: z.array(z.string()),
    text: z.string().nullable(),
  }),
]);
export type JobInput = z.infer<typeof jobInput>;
export const inputsRequest = leased.extend({
  after: z.number().int().nonnegative(),
  wait: z.number().int().min(0).max(MAX_POLL_SECONDS).default(MAX_POLL_SECONDS),
});
export const inputsResponse = z.object({
  parkForTasks: z.boolean().optional(),
  inputs: z.array(jobInput),
});

export const finishRequest = leased.extend({
  outcome: z.enum(["completed", "failed"]),
  summary: said(eventLimits.text).nullable(),
  /** How the agent names its change. */
  title: said(200).nullish(),
  error: said(4000).nullable(),
  /** With `failed`. Absent: `agent`. */
  cause: z.enum(causes).optional(),
  /** With `failed`: the agent did nothing at all, although it was started. */
  neverBegan: z.literal(true).optional(),
  /** With `failed`: others pushed to the branch meanwhile. The work is saved beside it. */
  moved: z.literal(true).optional(),
  /** What the supervisor pushed, or left with Lictory (`kept`). Null: the agent changed nothing. */
  pushed: z
    .object({
      branch: z.string().max(250),
      headSha: z.string().regex(/^[0-9a-f]{40,64}$/),
      files: z.array(z.string().max(1000)).max(3000),
    })
    .nullable(),
  mergedTaskHeads: z.array(commit).max(100).optional(),
  /** Absent when it failed before there was anything to publish. */
  machineCheck: z.object({ head: commit, passed: z.boolean() }).optional(),
  publication: z.enum(publications).optional(),
  /** The work's own head, wherever it is now. */
  headSha: commit.nullish(),
  /** Why the host does not have the work, or not all of it. */
  held: said(1000).nullish(),
  lastSeq: z.number().int().nonnegative(),
  usage: usage.nullable(),
});
/** The job's change as it is now. `patch` is a mailbox for `git am`, null when it is too large. */
export const diffRequest = leased.extend({
  memberId: memberId.optional(),
  ...jobDiff.pick({ files: true, truncated: true }).shape,
  base: commit,
  head: commit,
  patch: z.string().max(MAX_PATCH).nullable(),
});
/**
 * Work the code host did not take, for Lictory to keep: this as one line of JSON, then a git bundle
 * of everything after `base`.
 */
export const workRequest = leased.extend({
  member: memberSave.optional(),
  base: commit,
  head: commit,
});
export const workReadRequest = leased.extend({
  main: z.boolean().optional(),
  member: z
    .object({ id: memberId, generation: z.number().int().nonnegative() })
    .optional(),
});
/** Jobs whose files this machine keeps. The answer names those that have ended. */
export const endedRequest = leased.extend({
  jobs: z.array(z.string().max(100)).max(1000),
});
export const endedResponse = z.object({ ended: z.array(z.string()) });
export const fileReadRequest = leased.extend({ id: z.string().max(100) });
/** A file the agent hands to its job: this as one line of JSON, then the file. */
export const fileKeepRequest = leased.extend({
  name: z.string().min(1).max(300),
});
/**
 * The agents' own files of their conversations: this as one line of JSON, then the archive. An empty
 * archive takes back the one before.
 */
export const sessionRequest = leased.extend({
  /** People's input up to here had reached the agent. */
  inputSeq: z.number().int().nonnegative(),
});
/** A longer conversation is not kept: the next attempt starts from the job's log. */
export const MAX_SESSION = 32 * 2 ** 20;
export const releaseRequest = leased.extend({
  reason: said(400),
  /** What this machine knows about the reason. Absent: nobody knows, and the job counts it as a loss. */
  cause: z.enum(causes).optional(),
  /** The agent did nothing at all, although it was started. */
  neverBegan: z.literal(true).optional(),
  /** The agent was done, and this is what it said: only publishing is left. */
  done: z
    .object({
      summary: said(eventLimits.text).nullable(),
      title: said(200).nullish(),
    })
    .optional(),
  /** Nothing happens until a person says something. The job keeps its question and waits without a machine. */
  parked: z.boolean().optional(),
  lastSeq: z.number().int().nonnegative(),
});

export const protocolErrors = [
  "unauthorized",
  "lease_lost",
  "sequence_gap",
  "invalid",
  "conflict",
  "rate_limited",
  "unavailable",
] as const;
export type ProtocolErrorKind = (typeof protocolErrors)[number];

/**
 * Frames on `${NODE_API}/tunnel`. Each stream is one HTTP request or WebSocket to one attempt's engine.
 * A frame is: 1 byte type, 4 bytes big-endian stream id, payload.
 */
export const tunnelFrames = {
  open: 1,
  head: 2,
  data: 3,
  text: 4,
  end: 5,
  reset: 6,
  ack: 7,
  ready: 8,
  /** Opens a terminal to a coding tool's own sign-in: `signInOpen`. */
  signIn: 9,
} as const;
export const tunnelOpen = z.object({
  browser: z.string().length(64),
  attemptId: z.string(),
  /** Whether this person may use the engine's terminal. */
  terminal: z.boolean(),
  method: z.string(),
  path: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
  websocket: z.boolean(),
});
export const tunnelHead = z.object({
  status: z.number().int(),
  headers: z.array(z.tuple([z.string(), z.string()])),
});
