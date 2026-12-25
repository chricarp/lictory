import { after, before } from "node:test";
import { eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { hash, newSecret } from "@lictory/core/factory/machines/base";
import {
  addWorld,
  installCodeHost,
  removeCodeHost,
  run,
  start,
} from "@lictory/core/factory/machines/machines.test-helper";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";
import { exchange, ticket } from "@lictory/core/factory/workspaces/access";

export async function workspaceFixture(url: string | undefined) {
  const database = await openDatabase(url);
  const { db } = database;
  before(installCodeHost);
  after(async () => {
    removeCodeHost();
    await database.close();
  });
  const hub = { db, domain: "localhost", platform: "http://localhost" };
  async function login(userId: string) {
    const id = crypto.randomUUID();
    await db.insert(s.session).values({
      id,
      token: newSecret("test"),
      userId,
      expiresAt: new Date(Date.now() + 300_000),
      updatedAt: new Date(),
    });
    return id;
  }
  async function setup(memberId = "t") {
    const world = await addWorld(db);
    const { owner: userId, organizationId, first: node } = world;
    const credential = newSecret("lmachine_");
    await db
      .update(s.runner)
      .set({ credentialHash: hash(credential) })
      .where(eq(s.runner.id, node.id));
    const job = await start(db, world);
    const attempt = await run(db, node);
    const { given } = attempt;
    await attempt.say("agent", {
      id: memberId,
      name: "Reviewer",
      kind: "crew",
      parentId: "lead",
      codingTool: "claude",
      model: "big",
      task: "Check totals",
      status: "working",
      startedAt: new Date().toISOString(),
      endedAt: null,
      tokens: null,
      isolated: true,
      canStop: true,
      canMessage: true,
    });
    const loginId = await login(userId);
    const person = { userId, organizationId, loginId, sessionId: job.id };
    const link = await ticket(hub, person);
    const secret = new URL(link.url).hash.slice(1);
    const enter = () => exchange(hub, job.id, secret, "ticket", loginId);
    return {
      world,
      person,
      job,
      attempt,
      given,
      credential,
      node,
      secret,
      enter,
      link,
    };
  }

  return { db, hub, login, setup };
}
