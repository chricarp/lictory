import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before } from "node:test";
import { and, eq, gt, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { hash, newSecret } from "@lictory/core/factory/machines/base";
import {
  addWorld,
  installCodeHost,
  removeCodeHost,
  run,
  start,
  type World,
} from "@lictory/core/factory/machines/machines.test-helper";
import { authorize } from "@lictory/core/factory/workspaces/access";
import type { Login } from "@lictory/core/factory/workspaces/server";
import {
  addUser,
  openDatabase,
} from "@lictory/core/gateway/gateway.test-helper";

/** A page for the version of the engine that the test machines report. */
function clientFixture() {
  const dir = mkdtempSync(join(tmpdir(), "workspace-client-"));
  mkdirSync(join(dir, "assets"));
  for (const [name, text] of [
    ["workspace.json", '{"version":"1.0.0"}'],
    ["index.html", "<!doctype html><script>boot()</script><p>Workspace"],
    ["assets/app.js", "app()"],
    ["assets/app.css", "p{}"],
  ])
    writeFileSync(join(dir, name!), text!);
  process.env.WORKSPACE_CLIENT_DIR = dir;
  after(() => rmSync(dir, { recursive: true, force: true }));
}

export async function workspaceFixture(
  url: string | undefined,
  // The page a script took out of the engine's image, instead of a stand-in.
  realClient = false,
) {
  const database = await openDatabase(url);
  const { db } = database;
  if (!realClient) clientFixture();
  before(installCodeHost);
  after(async () => {
    removeCodeHost();
    await database.close();
  });
  const hub = { db, platform: "http://localhost" };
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
  /** Reads the cookie `login=<id>` where the API reads its signed one. */
  const signedIn: Login = async (headers) => {
    const id = /(?:^|; )login=([\w-]+)/.exec(headers.get("cookie") ?? "")?.[1];
    if (!id) return null;
    const [found] = await db
      .select({ id: s.session.id, userId: s.session.userId })
      .from(s.session)
      .where(and(eq(s.session.id, id), gt(s.session.expiresAt, sql`now()`)));
    return found ? { session: found } : null;
  };
  /** A member of the organization, and of the project where a role is given. */
  async function colleague(
    world: World,
    project: "member" | "admin" | null = "member",
    terminalAccess = false,
  ) {
    const { organizationId, projectId } = world;
    const userId = await addUser(db, "Cam");
    await db.insert(s.member).values({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role: "member",
      createdAt: new Date(),
    });
    if (project)
      await db.insert(s.projectMember).values({
        organizationId,
        projectId,
        userId,
        role: project,
        terminalAccess,
      });
    return userId;
  }
  // Work on an item has the item's project.
  const inProject = (world: World, sessionId: string) =>
    db
      .update(s.agentSession)
      .set({ projectId: world.projectId })
      .where(eq(s.agentSession.id, sessionId));
  async function setup(memberId = "t", project = true) {
    const world = await addWorld(db);
    const { owner: userId, organizationId, first: node } = world;
    const credential = newSecret("lmachine_");
    await db
      .update(s.runner)
      .set({ credentialHash: hash(credential) })
      .where(eq(s.runner.id, node.id));
    const job = await start(db, world);
    if (project) await inProject(world, job.id);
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
    const as = async (who: string) => ({
      userId: who,
      organizationId,
      loginId: await login(who),
      sessionId: job.id,
    });
    const enter = (who: { loginId: string; userId: string }) =>
      authorize(hub, job.id, { id: who.loginId, userId: who.userId });
    return {
      world,
      person: await as(userId),
      as,
      enter,
      job,
      attempt,
      given,
      credential,
      node,
    };
  }

  return { db, hub, login, signedIn, colleague, inProject, setup };
}
