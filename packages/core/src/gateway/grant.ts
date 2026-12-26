import { randomBytes, createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import type { Tx } from "@lictory/core/domain/service";
import { signalFactory } from "@lictory/core/factory/signals";
import { recoverSteering } from "@lictory/core/factory/store";
import { endProbe, takeProbe } from "@lictory/core/gateway/breaker";
import { budgetWait, priceProblem } from "@lictory/core/gateway/budgets";
import {
  chooseConnection,
  connectionsOf,
  type ConnectionRow,
} from "@lictory/core/gateway/choice";
import { takeSignIn } from "@lictory/core/gateway/sign-ins";
import { platformUrl } from "@lictory/core/lib/auth-base-url";
import type { Wait } from "@lictory/machine-protocol/causes";
import {
  pastGateway,
  type CodingTool,
  type ModelWire,
} from "@lictory/machine-protocol/profiles";

// What an attempt gets to reach its model: a key of its own for the gateway,
// or the plan its machine is signed in to. A provider's key never leaves the
// server.

export type ModelAccessInput = {
  organizationId: string;
  sessionId: string;
  // Its row exists: the key belongs to it, and its machine has the sign-ins.
  attemptId: string;
  agent: typeof s.agent.$inferSelect;
  requestedById: string;
  // Somebody named the hosts this attempt reaches.
  hostsLimited?: boolean;
  participantId?: string;
  // A plan or personal connection can be read by everyone sharing this sandbox.
  mixedOwners?: boolean;
  crewOwnerId?: string;
  planForTool?: string;
};
export type ModelAccess =
  // Nothing to run it with now. `until`: when it is worth asking again.
  | { wait: Wait }
  // Through the gateway.
  | {
      baseUrl: string;
      key: string;
      wires: ModelWire[];
      hostsLimited: boolean;
      model: string;
      pictures: boolean;
    }
  // With the plan its machine is signed in to; no call passes Lictory.
  | {
      signIn: { connectionId: string; serial: string };
      model: string | null;
      pictures: boolean;
    };

// A model that reads no pictures refuses the whole turn, and every one after
// it. Only these vendors' own models are known to read them; any other agent
// gets a picture as a file.
const pictures = ({ provider }: ConnectionRow, tool: CodingTool) =>
  (provider === "anthropic" ||
    provider === "openai" ||
    pastGateway(provider)) &&
  (tool === "claude" || tool === "codex");

export const GATEWAY_KEY = "lictorymodel_";
export const GATEWAY_PATH = "/api/machine/model";
export const hashKey = (key: string) =>
  createHash("sha256").update(key).digest("hex");

type SessionRow = typeof s.agentSession.$inferSelect;
export const oneOwner = (connection: Pick<ConnectionRow, "name">) =>
  `${connection.name} is one person's own connection. It only serves work they start and steer themselves.`;

// A person's own key or plan serves only what that person started and nobody
// else directed: provider terms do not let a company share it.
async function ownWork(
  tx: Tx,
  connection: ConnectionRow,
  session: SessionRow,
  requestedById: string,
) {
  if (connection.ownerId === null) return true;
  if (
    requestedById !== connection.ownerId ||
    session.startedByPolicy ||
    session.startedByResponsibility
  )
    return false;
  const steeredBy = await recoverSteering(tx, session.organizationId, session);
  return steeredBy.every((id) => id === connection.ownerId);
}

// Runs in the claiming transaction, so the key exists exactly when the
// attempt does. After `{ wait }` nothing was written.
export async function grantModelAccess(
  tx: Tx,
  input: ModelAccessInput,
): Promise<ModelAccess> {
  const { organizationId, sessionId, attemptId, agent, requestedById } = input;
  const setup = (text: string): ModelAccess => ({
    wait: { on: "setup", text },
  });
  const [found] = await tx
    .select({ session: s.agentSession, runnerId: s.sessionAttempt.runnerId })
    .from(s.sessionAttempt)
    .innerJoin(
      s.agentSession,
      eq(s.agentSession.id, s.sessionAttempt.sessionId),
    )
    .where(
      and(
        eq(s.sessionAttempt.id, attemptId),
        eq(s.sessionAttempt.organizationId, organizationId),
        eq(s.agentSession.id, sessionId),
        eq(s.agentSession.organizationId, organizationId),
      ),
    );
  if (
    !found ||
    agent.organizationId !== organizationId ||
    found.session.requestedById !== requestedById
  )
    throw new Error(`No attempt ${attemptId} of session ${sessionId}.`);
  const { session, runnerId } = found;

  const choice = chooseConnection(
    agent,
    await connectionsOf(tx, organizationId),
    requestedById,
  );
  if ("problem" in choice) return setup(choice.problem);
  const { connection, tool, wire, model } = choice;
  if (
    (input.mixedOwners ||
      (connection.ownerId &&
        input.crewOwnerId &&
        connection.ownerId !== input.crewOwnerId)) &&
    (connection.ownerId !== null || pastGateway(connection.provider))
  )
    return setup(
      "A plan or personal connection needs a crew owned by one person. Choose an organization key or change the crew.",
    );
  if (
    input.planForTool &&
    pastGateway(connection.provider) &&
    input.planForTool !== connection.id
  )
    return setup(
      "This coding tool already uses another sign-in in this session.",
    );
  if (!(await ownWork(tx, connection, session, requestedById)))
    return setup(oneOwner(connection));

  const budget = await budgetWait(
    tx,
    { organizationId, projectId: session.projectId, agentId: agent.id },
    priceProblem(agent, connection, model),
  );
  if (budget)
    return {
      wait: {
        on: budget.until ? "budget" : "setup",
        text: budget.text,
        ...(budget.until && { until: budget.until.toISOString() }),
      },
    };
  const down = await takeProbe(
    tx,
    [{ organizationId, kind: "model", key: connection.id }],
    sessionId,
  );
  if (down) return { wait: down };
  // Who paid for a conversation decides who may go on with it.
  await tx
    .update(s.sessionAttempt)
    .set(
      input.participantId
        ? {
            crewConnections: sql`${s.sessionAttempt.crewConnections} || ${JSON.stringify({ [input.participantId]: connection.id })}::jsonb`,
          }
        : { connectionId: connection.id },
    )
    .where(
      and(
        eq(s.sessionAttempt.id, attemptId),
        eq(s.sessionAttempt.organizationId, organizationId),
      ),
    );

  if (pastGateway(connection.provider)) {
    const taken = await takeSignIn(tx, {
      organizationId,
      runnerId,
      attemptId,
      connection,
    });
    if ("wait" in taken) {
      await endProbe(tx, organizationId, sessionId);
      return taken;
    }
    return {
      signIn: { connectionId: connection.id, serial: taken.serial },
      model,
      pictures: pictures(connection, tool),
    };
  }
  const key = `${GATEWAY_KEY}${randomBytes(32).toString("base64url")}`;
  const hostsLimited = input.hostsLimited ?? false;
  await tx.insert(s.gatewayKey).values({
    hash: hashKey(key),
    agentId: agent.id,
    participantId: input.participantId,
    organizationId,
    sessionId,
    attemptId,
    connectionId: connection.id,
    models: [model!],
    hostsLimited,
  });
  return {
    baseUrl: `${platformUrl().replace(/\/+$/, "")}${GATEWAY_PATH}`,
    key,
    wires: [wire!],
    hostsLimited,
    model: model!,
    pictures: pictures(connection, tool),
  };
}

// Ends what an attempt was given. The signal ends its open calls at once.
export async function revokeModelAccess(
  tx: Tx,
  attemptId: string,
): Promise<void> {
  const [attempt] = await tx
    .select({
      organizationId: s.sessionAttempt.organizationId,
      sessionId: s.sessionAttempt.sessionId,
    })
    .from(s.sessionAttempt)
    .where(eq(s.sessionAttempt.id, attemptId));
  if (!attempt) return;
  await tx.delete(s.gatewayKey).where(eq(s.gatewayKey.attemptId, attemptId));
  await endProbe(tx, attempt.organizationId, attempt.sessionId);
  await signalFactory(tx, attempt);
}
