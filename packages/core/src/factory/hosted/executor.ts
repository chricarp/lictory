import { and, asc, eq, inArray } from "drizzle-orm";
import {
  isStepCount,
  streamText,
  tool,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { allParts } from "@lictory/core/contracts/parts";
import * as s from "@lictory/core/db/schema";
import type {
  AnyCapability,
  CapabilityContext,
  Principal,
} from "@lictory/core/capabilities/core";
import { noEffects } from "@lictory/core/capabilities/core";
import {
  aiConfigured,
  languageModel,
  providerOptions,
  requireModel,
} from "@lictory/core/ai/provider";
import {
  describeProviderError,
  isProviderError,
} from "@lictory/core/ai/analyzer";
import { DomainError } from "@lictory/core/domain/errors";
import type { Database } from "@lictory/core/domain/service";
import {
  hostedConfig,
  type HostedConfig,
} from "@lictory/core/factory/hosted/config";
import {
  ASK_PERSON,
  askPersonInput,
  FINISH,
  LOAD_TOOLS,
  MODEL_STEP,
  rebuildRun,
  SETTLING,
  type ToolCall,
} from "@lictory/core/factory/hosted/conversation";
import { hostedSystemPrompt } from "@lictory/core/factory/hosted/prompt";
import {
  finishInput,
  hostedCapabilities,
  hostedTools,
  loadedFamilies,
  loadToolsResult,
  notLoaded,
  recordedInput,
  cutResult,
  replayable,
  runCapability,
} from "@lictory/core/factory/hosted/tools";
import {
  limits,
  runnerPhases,
  tokenCount,
  type SessionUsage,
} from "@lictory/core/factory/protocol";
import { heartbeat, type RunnerRow } from "@lictory/core/factory/runners";
import {
  appendRunnerEvents,
  completeRun,
  parkHostedSession,
  runUsage,
  startRun,
} from "@lictory/core/factory/sessions";
import type { SessionRow } from "@lictory/core/factory/store";
import { steeringText } from "@lictory/core/factory/agents";
import {
  connectorToolsFor,
  type ConnectorToolSet,
} from "@lictory/core/connectors/tools";

// Executes one hosted session for as long as it has work: Lictory's worker
// acting as the organization's hosted runner, through the same functions a
// runner's HTTP calls reach (start, events with their sequences, complete),
// so statuses, fencing, the log, approval requests, cards, threads and
// notifications are the Factory's own (docs/internals/factory.md#hosted-sessions).
//
// The log is the checkpoint. Each step rebuilds the run from it, records
// the model's calls before running them and their results after; when the
// session waits on a person, or the worker shuts down, the session is
// parked and the next worker continues from the log. Calls a stopped worker
// left without a result are run again only when that is safe; otherwise the
// log and the model are told the outcome is uncertain.

export type HostedWork = {
  runner: RunnerRow;
  session: SessionRow;
  leaseToken: string;
};

export type HostedOutcome =
  | "completed"
  | "failed"
  | "parked"
  // Canceled, its lease lost or ended elsewhere: nothing more is written.
  | "stopped";

export type HostedOptions = {
  // Shutdown: park at the next step boundary.
  stopping?: AbortSignal;
  // Shutdown budget nearly spent: abort the model call and park.
  cancel?: AbortSignal;
  // Tests substitute the model; otherwise the configured provider's.
  model?: LanguageModel;
  config?: HostedConfig;
  // How often the lease is renewed and the session's status checked
  // while a step runs.
  watchMs?: number;
};

class Lost extends Error {}

const ACTIVE = ["assigned", "running", "waiting"] as const;

const isLeaseLost = (error: unknown) =>
  error instanceof DomainError && error.kind === "lease_lost";

const uncertain = (name: string) =>
  `Lictory stopped while ${name} was running, before its result was recorded. Its outcome is uncertain, so it was not run again: check the current state before doing it again.`;

export async function runHostedSession(
  db: Database,
  work: HostedWork,
  options: HostedOptions = {},
): Promise<HostedOutcome> {
  const { runner, leaseToken } = work;
  const sessionId = work.session.id;
  const organizationId = runner.organizationId;
  const config = options.config ?? hostedConfig();
  const started = Date.now();
  let sequence = work.session.runnerSequence;
  // The run's usage after this execution's latest model step; every write
  // after it carries it (the stored total survives parking).
  let usage: SessionUsage | undefined;

  // The lease: renewed while the session runs; a cancel (or a lost lease)
  // aborts the step in flight. Writes are fenced by the lease anyway.
  const lost = new AbortController();
  const done = new AbortController();
  const abort = AbortSignal.any([
    lost.signal,
    ...(options.cancel ? [options.cancel] : []),
  ]);
  const watch = (async () => {
    const every = options.watchMs ?? 5_000;
    let renewedAt = Date.now();
    while (!done.signal.aborted && !lost.signal.aborted) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, every);
        done.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
      if (done.signal.aborted) return;
      try {
        if (Date.now() - renewedAt > 30_000) {
          const result = await heartbeat(db, runner, {
            os: runner.os,
            arch: runner.arch,
            version: runner.version,
            hostname: runner.hostname,
            harnesses: [],
            labels: runner.labels,
            maxSessions: runner.maxSessions,
            isolation: "host",
            sessions: [{ sessionId, leaseToken }],
          });
          renewedAt = Date.now();
          runner.lastSeenAt = new Date();
          if (!result.leases[0]?.held) lost.abort(new Lost());
        } else {
          const [row] = await db
            .select({
              status: s.agentSession.status,
              leaseToken: s.agentSession.leaseToken,
            })
            .from(s.agentSession)
            .where(
              and(
                eq(s.agentSession.organizationId, organizationId),
                eq(s.agentSession.id, sessionId),
              ),
            );
          if (
            row?.leaseToken !== leaseToken ||
            !(ACTIVE as readonly string[]).includes(row.status)
          )
            lost.abort(new Lost());
        }
      } catch {
        // A failed check is retried; a lost lease fails the next write.
      }
    }
  })();

  // Appends runner events with this attempt's sequences.
  const write = async (
    events: { type: string; data: Record<string, unknown> }[],
  ) => {
    if (!events.length) return null;
    const at = new Date().toISOString();
    const batch = events.map((event) => ({
      seq: ++sequence,
      type: event.type,
      at,
      data: event.data,
    }));
    try {
      return await appendRunnerEvents(
        db,
        runner,
        sessionId,
        leaseToken,
        batch,
        undefined,
        usage,
      );
    } catch (error) {
      sequence -= batch.length;
      if (isLeaseLost(error)) throw new Lost();
      throw error;
    }
  };
  const finish = async (
    outcome: "completed" | "failed",
    text: { summary?: string; error?: string },
  ) => {
    try {
      await completeRun(db, runner, sessionId, {
        leaseToken,
        outcome,
        summary: text.summary?.slice(0, limits.text),
        error: text.error?.slice(0, 4000),
        lastSeq: sequence,
        usage,
      });
    } catch (error) {
      if (isLeaseLost(error)) throw new Lost();
      throw error;
    }
    return outcome;
  };
  const fail = async (message: string) => {
    await write([{ type: "error", data: { message: message.slice(0, 4000) } }]);
    return finish("failed", { error: message });
  };
  const park = async () => {
    try {
      await parkHostedSession(
        db,
        runner,
        sessionId,
        leaseToken,
        undefined,
        usage,
      );
    } catch (error) {
      if (isLeaseLost(error)) throw new Lost();
      throw error;
    }
    return "parked" as const;
  };

  // The agent's connector tools (docs/internals/agents-at-work.md#connectors),
  // read once per execution; their connections close when it ends.
  let connectorSet: ConnectorToolSet | null = null;
  const connectorsFor = async (agentId: string) =>
    (connectorSet ??= await connectorToolsFor(db, {
      organizationId,
      agentId,
      sessionId,
    }));

  try {
    if (work.session.status === "assigned")
      try {
        await startRun(db, runner, sessionId, leaseToken);
      } catch (error) {
        if (isLeaseLost(error)) throw new Lost();
        throw error;
      }
    else if (work.session.status === "waiting") {
      // Taken because a person wrote: it works again.
      const state = await readState(db, organizationId, sessionId);
      const run = state && rebuild(state);
      if (run && !run.pending.length && run.undelivered)
        await write([
          { type: "status", data: { phase: runnerPhases.working } },
        ]);
    }
    for (;;) {
      if (lost.signal.aborted) throw new Lost();
      if (options.stopping?.aborted || options.cancel?.aborted)
        return await park();
      const state = await readState(db, organizationId, sessionId);
      if (!state) throw new Lost();
      const { session, agent } = state;
      if (session.leaseToken !== leaseToken) throw new Lost();
      if (session.status === "waiting") return await park();
      if (session.status !== "running") throw new Lost();
      // Before any content is sent.
      if (!aiConfigured())
        return await fail(
          `${agent.name} works with Lictory Intelligence, which has no usable AI model. An instance administrator fixes it at /admin/ai.`,
        );
      if (agent.archivedAt)
        return await fail(`${agent.name} was archived, so it stopped.`);
      const capabilities = hostedCapabilities(principalFor(state));
      const run = rebuild(state);

      if (run.pending.length) {
        // Connector calls waiting for a person's approval wait with them.
        if (run.pending.some((c) => c.approval?.decision === null))
          return await park();
        // A stopped worker left these (once they started running), a
        // question lost its answer, or a person answered the approvals the
        // step's calls waited for.
        await settle(run.pending, { recovered: run.settleStarted });
        continue;
      }
      if (run.interrupted && !run.undelivered) {
        await write([
          {
            type: "status",
            data: {
              phase: runnerPhases.awaitingMessage,
              message: "Waiting for the next message.",
            },
          },
        ]);
        continue;
      }
      if (run.steps >= config.maxSteps)
        return await fail(
          `${agent.name} used its ${config.maxSteps} steps without finishing. Read what it did, then retry it or give it a narrower task.`,
        );
      if (Date.now() - started > config.maxWorkMs)
        return await fail(
          `${agent.name} worked for ${Math.round(config.maxWorkMs / 60_000)} minutes without finishing. Read what it did, then retry it or give it a narrower task.`,
        );

      // One model step: marked first, so people's messages that arrive
      // while the model thinks are delivered after it.
      await write([{ type: "status", data: { phase: MODEL_STEP } }]);
      const connectors = await connectorsFor(agent.id);
      const tools = {
        ...hostedTools(
          capabilities,
          organizationId,
          loadedFamilies(state.events),
        ),
        ...modelOnly(connectors.tools),
      };
      let step: Awaited<ReturnType<typeof modelStep>>;
      try {
        step = await modelStep({
          model: options.model ?? (await modelFor(agent.model)),
          system: hostedSystemPrompt({
            agent: {
              name: agent.name,
              handle: agent.handle,
              // The steering version the session was started with.
              instructions: await steeringText(
                db,
                agent,
                session.steeringVersion,
              ),
              access: agent.access === "read" ? "read" : "write",
            },
            owner: state.ownerName,
            organization: state.organization,
            parts: state.parts,
            projects: state.projectKeys,
            workItem: state.workItem,
            context: session.context,
            now: new Date(),
          }),
          messages: run.messages,
          tools,
          signal: abort,
        });
      } catch (error) {
        if (abort.aborted) {
          if (lost.signal.aborted) throw new Lost();
          return await park();
        }
        return await fail(
          isProviderError(error)
            ? describeProviderError(error, "Retry the session")
            : `The model call failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      // This execution's latest total, or the stored one when it has
      // none yet (a step's usage may still wait for its first write).
      const before = usage ?? runUsage(session);
      usage = {
        inputTokens: (before?.inputTokens ?? 0) + step.usage.inputTokens,
        outputTokens: (before?.outputTokens ?? 0) + step.usage.outputTokens,
        turns: (before?.turns ?? 0) + 1,
        ...((step.usage.model ?? before?.model)
          ? { model: step.usage.model ?? before?.model }
          : {}),
      };
      const calls: ToolCall[] = [];
      const events: { type: string; data: Record<string, unknown> }[] = [];
      if (step.reasoning.trim())
        events.push({
          type: "reasoning",
          data: { text: step.reasoning.slice(0, limits.text) },
        });
      if (step.text.trim())
        events.push({
          type: "message",
          data: { text: step.text.slice(0, limits.text) },
        });
      const asks: ToolCall[] = [];
      let finished: string | null = null;
      for (const call of step.calls) {
        if (call.name === ASK_PERSON) {
          asks.push({
            callId: call.callId,
            name: call.name,
            input:
              call.input && typeof call.input === "object"
                ? (call.input as Record<string, unknown>)
                : {},
            result: null,
            asked: false,
            sequence: 0,
          });
          continue;
        }
        if (call.name === FINISH) {
          const parsed = finishInput.safeParse(call.input);
          finished = parsed.success ? parsed.data.summary : step.text.trim();
          continue;
        }
        const capability = capabilities.get(call.name);
        const input = recordedInput(capability, call.input);
        const recorded: ToolCall = {
          callId: call.callId,
          name: call.name,
          input,
          sequence: 0,
          result: call.invalid
            ? {
                output:
                  (capabilities.has(call.name) && !(call.name in tools)
                    ? notLoaded(call.name)
                    : null) ?? `The call was not valid: ${call.error}`,
                isError: true,
              }
            : null,
          asked: false,
        };
        events.push({
          type: "tool_call",
          data: { callId: call.callId, name: call.name, input },
        });
        // A call refused before it runs is answered with its record, so no
        // later settle (after an approval, or a stopped worker) can run it.
        if (recorded.result)
          events.push({
            type: "tool_result",
            data: { callId: call.callId, ...recorded.result },
          });
        else calls.push(recorded);
      }
      await write(events);
      // Connector calls that ask a person first: every request is raised
      // before any of the step's calls runs, and the step waits for the
      // answers (the session is waiting on a person meanwhile).
      const approvals = calls.filter(
        (call) => !call.result && connectors.toolApproval[call.name],
      );
      if (approvals.length) {
        await write(
          approvals.map((call) => ({
            type: "approval_request",
            data: {
              ...connectors.approvalRequest(call.name, call.input, call.callId),
              forCallId: call.callId,
            },
          })),
        );
        if (!asks.length) continue;
      } else await settle(calls, { recovered: false });
      if (asks.length) {
        // One question at a time; a second is answered as such.
        const [ask, ...more] = asks;
        const parsed = askPersonInput.safeParse(ask!.input);
        await write([
          ...more.map((extra) => ({
            type: "tool_result",
            data: {
              callId: extra.callId,
              output: "Ask one question at a time; this one was not asked.",
              isError: true,
            },
          })),
          {
            type: "approval_request",
            data: {
              requestId: ask!.callId,
              title: parsed.success
                ? parsed.data.question
                : questionOf(ask!.input),
              ...(parsed.success && parsed.data.why
                ? { reason: parsed.data.why }
                : {}),
            },
          },
        ]);
        continue;
      }
      if (finished !== null)
        return await finish("completed", {
          summary: finished || run.lastText || undefined,
        });
      if (!step.calls.length) {
        // The agent answered without asking or finishing: unless a person
        // wrote meanwhile, its answer ends the session, as a harness's
        // turn does.
        const after = await readState(db, organizationId, sessionId);
        if (after && rebuild(after).undelivered) continue;
        return await finish("completed", {
          summary: step.text.trim() || run.lastText || undefined,
        });
      }
    }
  } catch (error) {
    if (error instanceof Lost || lost.signal.aborted) return "stopped";
    throw error;
  } finally {
    done.abort();
    await watch;
    await (connectorSet as ConnectorToolSet | null)
      ?.close()
      .catch(() => undefined);
  }

  // Runs recorded calls in order and records their results. Recovered
  // calls (a stopped worker's) run again only when that is safe.
  async function settle(calls: ToolCall[], how: { recovered: boolean }) {
    const state = await readState(db, organizationId, sessionId);
    if (!state) throw new Lost();
    const principal = principalFor(state);
    const ctx: CapabilityContext = { db, principal, effects: noEffects };
    const capabilities = hostedCapabilities(principal);
    const connectors = await connectorsFor(state.agent.id);
    if (calls.some((call) => !call.result && call.name !== ASK_PERSON))
      await write([{ type: "status", data: { phase: SETTLING } }]);
    // A shutdown lets recorded calls finish: they are short, and a call
    // recorded but never run would read as uncertain to the next worker.
    for (const call of calls) {
      if (lost.signal.aborted) throw new Lost();
      if (call.name === ASK_PERSON) {
        // Its answer never came (the request ended): say so.
        await write([
          {
            type: "tool_result",
            data: {
              callId: call.callId,
              output: "The question was not answered.",
              isError: true,
            },
          },
        ]);
        continue;
      }
      let result = call.result;
      // Loading tools changes only what the next step is shown.
      if (!result && call.name === LOAD_TOOLS)
        result = loadToolsResult(capabilities, call.input);
      const external = connectors.tools[call.name];
      if (!result && external && !capabilities.has(call.name)) {
        // An outside system: never run again once it may have run.
        if (how.recovered) {
          result = { output: uncertain(call.name), isError: true };
          await write([
            {
              type: "error",
              data: {
                message: `${uncertain(call.name)} ${state.agent.name} was told.`,
              },
            },
          ]);
        } else if (call.approval && call.approval.decision !== "approve")
          result = {
            output: `A person declined this call to ${call.name}; it was not made.`,
            isError: true,
          };
        else {
          const outcome: unknown = await external.execute!(call.input, {
            toolCallId: call.callId,
            messages: [],
            context: {},
          });
          const failed =
            !!outcome &&
            typeof outcome === "object" &&
            ("failed" in outcome || "refused" in outcome);
          result = {
            output: cutResult(JSON.stringify(outcome) ?? "null"),
            isError: failed,
          };
        }
      }
      const capability: AnyCapability | undefined = capabilities.get(call.name);
      if (!result && !capability)
        result = {
          output: `${call.name} is not one of your tools in this session.`,
          isError: true,
        };
      if (!result && how.recovered && !replayable(capability!)) {
        result = { output: uncertain(call.name), isError: true };
        await write([
          {
            type: "error",
            data: {
              message: `${uncertain(call.name)} ${state.agent.name} was told.`,
            },
          },
        ]);
      }
      result ??= await runCapability(
        ctx,
        capability!,
        organizationId,
        call.input,
      );
      await write([
        {
          type: "tool_result",
          data: {
            callId: call.callId,
            output: result.output,
            ...(result.isError ? { isError: true } : {}),
          },
        },
      ]);
    }
  }
}

// --------------------------------------------------------------- reading

type State = NonNullable<Awaited<ReturnType<typeof readState>>>;

async function readState(
  db: Database,
  organizationId: string,
  sessionId: string,
) {
  const [row] = await db
    .select({ session: s.agentSession, agent: s.agent })
    .from(s.agentSession)
    .innerJoin(s.agent, eq(s.agent.id, s.agentSession.agentId))
    .where(
      and(
        eq(s.agentSession.organizationId, organizationId),
        eq(s.agentSession.id, sessionId),
      ),
    );
  if (!row) return null;
  const { session, agent } = row;
  const [events, carried, owner, organization, item, projects] =
    await Promise.all([
      db
        .select({
          sequence: s.agentSessionEvent.sequence,
          type: s.agentSessionEvent.type,
          data: s.agentSessionEvent.data,
        })
        .from(s.agentSessionEvent)
        .where(eq(s.agentSessionEvent.sessionId, session.id))
        .orderBy(asc(s.agentSessionEvent.sequence)),
      // People's messages as inputs, for those a retry carried over.
      db
        .select({ data: s.agentSessionInput.data })
        .from(s.agentSessionInput)
        .where(
          and(
            eq(s.agentSessionInput.sessionId, session.id),
            eq(s.agentSessionInput.kind, "message"),
          ),
        )
        .orderBy(asc(s.agentSessionInput.sequence)),
      db
        .select({ name: s.user.name })
        .from(s.user)
        .where(eq(s.user.id, agent.ownerId))
        .then((r) => r[0]),
      db
        .select({
          name: s.organization.name,
          slug: s.organization.slug,
          work: s.organizationParts.work,
          factory: s.organizationParts.factory,
        })
        .from(s.organization)
        .leftJoin(
          s.organizationParts,
          eq(s.organizationParts.organizationId, s.organization.id),
        )
        .where(eq(s.organization.id, organizationId))
        .then((r) => r[0]),
      session.workItemId
        ? db
            .select({
              number: s.workItem.number,
              title: s.workItem.title,
              key: s.project.key,
            })
            .from(s.workItem)
            .innerJoin(s.project, eq(s.project.id, s.workItem.projectId))
            .where(
              and(
                eq(s.workItem.organizationId, organizationId),
                eq(s.workItem.id, session.workItemId),
              ),
            )
            .then((r) => r[0])
        : undefined,
      agent.projectIds?.length
        ? db
            .select({ key: s.project.key })
            .from(s.project)
            .where(
              and(
                eq(s.project.organizationId, organizationId),
                inArray(s.project.id, agent.projectIds),
              ),
            )
        : undefined,
    ]);
  return {
    session,
    agent,
    events,
    carried: carriedByRetry(carried.map((m) => m.data)),
    ownerName: owner?.name ?? "A member",
    organization: {
      name: organization?.name ?? "",
      slug: organization?.slug ?? "",
    },
    parts: {
      work: organization?.work ?? allParts.work,
      factory: organization?.factory ?? allParts.factory,
    },
    workItem: item
      ? { key: `${item.key}-${item.number}`, title: item.title }
      : null,
    projectKeys: projects ? projects.map((p) => p.key) : null,
  };
}

// The messages the last retry carried over. A retry copies every message
// people sent (never earlier copies), marked carried, just before the run
// starts; a hosted run reads no inputs, so the current run's copies are the
// last contiguous block of them (a first run has none).
export function carriedByRetry(inputs: readonly Record<string, unknown>[]) {
  let end = inputs.length;
  while (end > 0 && inputs[end - 1]!.carried !== true) end--;
  let start = end;
  while (start > 0 && inputs[start - 1]!.carried === true) start--;
  return inputs
    .slice(start, end)
    .map((m) => (typeof m.text === "string" ? m.text : ""));
}

function rebuild(state: State) {
  return rebuildRun({
    task: state.session.prompt,
    carried: state.carried,
    events: state.events,
  });
}

// The session's agent as a principal, as its session token would make it
// over MCP: the owner's authority narrowed by the agent's scope.
function principalFor(state: State): Principal {
  const { agent, session } = state;
  const access = agent.access === "read" ? "read" : "write";
  return {
    userId: agent.ownerId,
    surface: "mcp",
    tokenId: session.accessTokenId,
    access,
    client: "Lictory (hosted)",
    agentName: agent.name,
    agent: {
      id: agent.id,
      organizationId: agent.organizationId,
      name: agent.name,
      handle: agent.handle,
      access,
      projectIds: agent.projectIds ?? null,
      sessionId: session.id,
    },
    parts: state.parts,
  };
}

// --------------------------------------------------------------- the model

// The instance's provider, with the agent's model when it names one.
async function modelFor(model: string | null) {
  const config = requireModel();
  return languageModel(model ? { ...config, model } : config);
}

type StepCall = {
  callId: string;
  name: string;
  input: unknown;
  invalid: boolean;
  error: string;
};

// The question of an ask_person call whose input was not valid.
function questionOf(input: unknown) {
  const question = (input as { question?: unknown } | null)?.question;
  return typeof question === "string" && question.trim()
    ? question.trim().slice(0, 300)
    : "A question";
}

const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : error === undefined || error === null
        ? ""
        : JSON.stringify(error);

async function modelStep(input: {
  model: LanguageModel;
  system: string;
  messages: ModelMessage[];
  tools: ToolSet;
  signal: AbortSignal;
}) {
  let failure: unknown;
  const result = streamText({
    model: input.model,
    system: input.system,
    messages: input.messages,
    tools: input.tools,
    // One step: the executor records and runs the calls itself.
    stopWhen: isStepCount(1),
    maxRetries: 1,
    abortSignal: input.signal,
    providerOptions,
    onError: ({ error }) => {
      failure ??= error;
    },
  });
  await result.consumeStream({
    onError: (error) => {
      failure ??= error;
    },
  });
  if (failure)
    throw failure instanceof Error ? failure : new Error(errorText(failure));
  input.signal.throwIfAborted();
  const content = await result.content;
  let text = "";
  let reasoning = "";
  const calls: StepCall[] = [];
  for (const part of content) {
    if (part.type === "text") text += part.text;
    else if (part.type === "reasoning") reasoning += part.text;
    else if (part.type === "tool-call")
      calls.push({
        callId: part.toolCallId,
        name: part.toolName,
        input: part.input,
        invalid: part.invalid === true,
        error: errorText(part.error),
      });
    else if (part.type === "tool-error") {
      const call = calls.find((c) => c.callId === part.toolCallId);
      const message = errorText(part.error);
      if (call) {
        call.invalid = true;
        call.error = message;
      } else
        calls.push({
          callId: part.toolCallId,
          name: part.toolName,
          input: part.input,
          invalid: true,
          error: message,
        });
    }
  }
  const reason = await result.finishReason;
  if (reason === "length" || reason === "content-filter" || reason === "error")
    throw new DomainError(
      "unavailable",
      "The AI provider cut the agent's answer short. Retry the session.",
    );
  // Lictory prices nothing: tokens and the model only.
  const [total, response] = await Promise.all([
    result.totalUsage,
    result.response,
  ]);
  const usage = {
    inputTokens: tokenCount(total.inputTokens),
    outputTokens: tokenCount(total.outputTokens),
    model: response.modelId ? response.modelId.slice(0, 200) : undefined,
  };
  return { text, reasoning, calls, usage };
}

// The model sees a connector tool's description and input, never its
// `execute`: the executor records each call in the log before running it.
function modelOnly(tools: ToolSet): ToolSet {
  const out: ToolSet = {};
  for (const [name, entry] of Object.entries(tools))
    out[name] = tool({
      description: entry.description,
      inputSchema: entry.inputSchema,
    });
  return out;
}
