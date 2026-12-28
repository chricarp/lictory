import { lock } from "@lictory/core/domain/service";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { invoke } from "@lictory/core/capabilities/registry";
import * as s from "@lictory/core/db/schema";
import { claim } from "@lictory/core/factory/machines/claim";
import {
  addMachine,
  addWorld,
  installLinkedCodeHost,
  linkRepository,
  removeCodeHost,
  run,
  sessionOf,
  start,
  silence,
  web,
  type World,
} from "@lictory/core/factory/machines/machines.test-helper";
import { secretsFor } from "@lictory/core/factory/machines/work";
import {
  addProject,
  addUser,
  openDatabase,
} from "@lictory/core/gateway/gateway.test-helper";

// What a project puts around its repository. A secret goes in, and leaves
// only for the machine of a live session that may have it.

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
before(installLinkedCodeHost);
after(async () => {
  removeCodeHost();
  await database.close();
});

const VALUE = "a-token-nobody-reads";
const tracker = { command: ["tracker"], environment: { TOKEN: "${API_KEY}" } };
type Seen = {
  repositoryId: string | null;
  environment: Record<string, unknown> & { secrets: { name: string }[] };
};

const calls = (world: World, userId = world.owner, projectId?: string) => {
  const call = (name: string, fields: Record<string, unknown> = {}) =>
    invoke(web(db, userId), name, {
      organizationId: world.organizationId,
      projectId: projectId ?? world.projectId,
      ...fields,
    });
  return {
    read: () => call("getProjectEnvironment") as Promise<Seen>,
    update: (fields: Record<string, unknown>) =>
      call("updateProjectEnvironment", fields),
    put: (name: string, fields: Record<string, unknown>) =>
      call("putProjectSecret", { name, ...fields }),
    remove: (name: string) => call("deleteProjectSecret", { name }),
  };
};
async function linkedWorld() {
  const world = await addWorld(db);
  await linkRepository(db, world, [world.projectId]);
  return { world, ...calls(world) };
}
const audited = (world: World, action: string) =>
  db
    .select()
    .from(s.auditEvent)
    .where(
      and(
        eq(s.auditEvent.organizationId, world.organizationId),
        eq(s.auditEvent.action, action),
      ),
    );

void test("a secret reaches the machine of a live session, and nobody else", async () => {
  const { world, read, update, put } = await linkedWorld();
  await put("API_KEY", { value: VALUE, scope: "agent" });
  await update({
    setupCommand: "npm ci",
    allowedHosts: ["registries"],
    services: [{ kind: "redis" }],
    variables: { STAGE: "test" },
    mcpServers: { tracker },
  });
  const seen = await read();
  assert.partialDeepStrictEqual(seen.environment, {
    setupCommand: "npm ci",
    variables: { STAGE: "test" },
    secrets: [{ name: "API_KEY", scope: "agent" }],
  });
  const told = await db
    .select()
    .from(s.auditEvent)
    .where(eq(s.auditEvent.organizationId, world.organizationId));
  assert.ok(!JSON.stringify([seen, told]).includes(VALUE));
  const [stored] = await db
    .select()
    .from(s.projectSecret)
    .where(eq(s.projectSecret.organizationId, world.organizationId));
  assert.ok(!stored!.value.includes(VALUE));

  await start(db, world);
  const { given, lease } = await run(db, world.first);
  const assigned = await audited(world, "agent_session.secrets_assigned");
  assert.deepEqual(
    assigned.map((r) => r.detail),
    [{ machine: "node-1", names: ["API_KEY"] }],
  );
  assert.equal(given.repository.setupCommand, "npm ci");
  assert.equal(given.repository.setupBranch, "main");
  assert.deepEqual(given.allowedHosts, ["registries"]);
  // The provider looks nothing up for it either.
  assert.equal(given.profile.gateway?.hostsLimited, true);
  assert.partialDeepStrictEqual(given.environment, {
    services: [{ kind: "redis" }],
    variables: { STAGE: "test" },
    secrets: [{ name: "API_KEY", value: VALUE, scope: "agent" }],
  });
  // The value stays a reference: the machine fills it in.
  assert.deepEqual(given.environment.mcpServers, { tracker });

  // Its machine hears them again after a crash, and no other one.
  const again = () => secretsFor(db, world.first, lease);
  assert.deepEqual(await again(), [
    { id: given.secretIds[0], name: "API_KEY", value: VALUE },
  ]);
  await assert.rejects(secretsFor(db, world.second, lease));
  await assert.rejects(
    secretsFor(db, world.first, { ...lease, leaseToken: "another" }),
  );
  // Another value is another secret, so the machine knows that it cannot
  // look for the one it gave the agent.
  await put("API_KEY", { value: "the-next-one", scope: "agent" });
  await put("NEW_SECRET", { value: "after-assignment" });
  assert.deepEqual(await again(), []);
  await silence(db, lease.attemptId);
  await assert.rejects(again());
  const reread = await audited(world, "agent_session.secrets_reread");
  assert.equal(reread.length, 1);
  assert.deepEqual(reread[0]!.detail, {
    machine: "node-1",
    names: ["API_KEY"],
  });
});

void test("a session that only reads gets no secret, and nothing that needs one", async () => {
  const { world, update, put } = await linkedWorld();
  await update({ setupCommand: "npm ci" });
  const reading = async () => {
    const { id } = await start(db, world);
    await db
      .update(s.agentSession)
      .set({ readOnly: true })
      .where(eq(s.agentSession.id, id));
    return run(db, world.first);
  };
  assert.equal((await reading()).given.repository.setupCommand, "npm ci");
  await put("API_KEY", { value: VALUE, scope: "agent" });
  await put("NPM_TOKEN", { value: VALUE });
  await update({
    mcpServers: { tracker, docs: { url: "https://docs.example.test" } },
  });
  const { given, lease } = await reading();
  assert.equal(given.repository.setupCommand, null);
  assert.deepEqual(given.secretIds, []);
  assert.deepEqual(given.environment.secrets, []);
  assert.deepEqual(Object.keys(given.environment.mcpServers), ["docs"]);
  assert.ok(!JSON.stringify(given).includes(VALUE));
  assert.deepEqual(await secretsFor(db, world.first, lease), []);
});

void test("only a project's administrators see or change what is around it", async () => {
  const { world, update, put } = await linkedWorld();
  const other = await addWorld(db);
  const mia = await addUser(db, "Mia");
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId: world.organizationId,
    userId: mia,
    role: "member",
    createdAt: new Date(),
  });
  await update({ image: "acme/build" });
  await put("NPM_TOKEN", { value: VALUE });
  for (const userId of [other.owner, mia]) {
    const them = calls(world, userId);
    await assert.rejects(them.read());
    await assert.rejects(them.update({ image: "evil/image" }));
    await assert.rejects(them.put("OTHER", { value: VALUE }));
    await assert.rejects(them.remove("NPM_TOKEN"));
  }
  const { environment } = await calls(world).read();
  assert.equal(environment.image, "acme/build");
  assert.equal(environment.secrets.length, 1);
});

void test("a setup secret becomes the agent's only from somebody who knows it", async () => {
  const { read, update, put, remove } = await linkedWorld();
  await assert.rejects(put("API_KEY", { scope: "setup" }), /Enter the value/);
  await put("API_KEY", { value: VALUE, scope: "setup" });
  await assert.rejects(put("API_KEY", { scope: "agent" }), /again/);
  await assert.rejects(update({ mcpServers: { tracker } }), /only setup/);
  await put("API_KEY", { value: VALUE, scope: "agent" });
  await update({ mcpServers: { tracker } });
  // What an MCP server needs cannot go away under it.
  await assert.rejects(put("API_KEY", { scope: "setup" }), /tracker/);
  await assert.rejects(remove("API_KEY"), /tracker/);
  await update({ mcpServers: {} });
  await remove("API_KEY");
  assert.deepEqual((await read()).environment.secrets, []);
});

void test("a project cannot set what Lictory sets, and what it leaves out stays", async () => {
  const { read, update, put } = await linkedWorld();
  await update({ variables: { STAGE: "test" }, setupCommand: "npm ci" });
  for (const name of [
    "ANTHROPIC_BASE_URL",
    "LICTORY_GATEWAY_KEY",
    "HOME",
    "PATH",
    "HTTPS_PROXY",
    "YARN_HTTP_PROXY",
    "NODE_EXTRA_CA_CERTS",
    "GIT_SSH_COMMAND",
    "lower_case",
  ])
    await assert.rejects(update({ variables: { [name]: "mine" } }), name);
  for (const name of ["PATH", "SSL_CERT_FILE", "GIT_ASKPASS"])
    await assert.rejects(put(name, { value: VALUE }), name);
  // A product that calls a model has a key of its own.
  await put("ANTHROPIC_API_KEY", { value: VALUE, scope: "agent" });
  await put("NPM_TOKEN", { value: VALUE });
  await assert.rejects(update({ variables: { NPM_TOKEN: "x" } }), /secret/);
  await assert.rejects(put("STAGE", { value: VALUE }), /variable/);
  await update({ services: [{ kind: "postgres" }] });
  assert.partialDeepStrictEqual((await read()).environment, {
    setupCommand: "npm ci",
    variables: { STAGE: "test" },
  });
});

void test("the environment is that of the session's own project and repository", async () => {
  const world = await addWorld(db);
  const second = await addProject(
    db,
    world.organizationId,
    "Books",
    world.owner,
  );
  await assert.rejects(calls(world).put("NPM_TOKEN", { value: VALUE }), /Link/);
  await linkRepository(db, world, [world.projectId, second]);
  await calls(world).put("NPM_TOKEN", { value: VALUE });
  await calls(world, world.owner, second).update({ setupCommand: "make" });

  // Open to everyone, two projects use the repository, and this session
  // belongs to neither.
  await db
    .update(s.project)
    .set({ visibility: "organization" })
    .where(eq(s.project.organizationId, world.organizationId));
  await start(db, world);
  const { given } = await run(db, world.first);
  assert.deepEqual(given.environment.secrets, []);
  assert.equal(given.repository.setupCommand, null);

  const works = async (projectId: string) => {
    const { id } = await start(db, world);
    await db
      .update(s.agentSession)
      .set({ projectId })
      .where(eq(s.agentSession.id, id));
    return (await run(db, world.first)).given;
  };
  assert.equal((await works(second)).repository.setupCommand, "make");
  const mine = await works(world.projectId);
  assert.equal(mine.environment.secrets.length, 1);
  assert.equal(mine.repository.setupCommand, null);

  // One the organization only knows by address gets nothing.
  await db
    .update(s.agent)
    .set({ maxConcurrentSessions: 4 })
    .where(eq(s.agent.id, world.agent.id));
  await start(db, world, {
    repositoryUrl: "https://code.example.test/outside/other.git",
  });
  assert.deepEqual((await run(db, world.second)).given.secretIds, []);

  // Unlinked, its secrets are gone with it.
  const { repositoryId } = await calls(world).read();
  await db
    .delete(s.codeRepositoryProject)
    .where(
      and(
        eq(s.codeRepositoryProject.organizationId, world.organizationId),
        eq(s.codeRepositoryProject.repositoryId, repositoryId!),
      ),
    );
  const left = await db
    .select()
    .from(s.projectSecret)
    .where(inArray(s.projectSecret.repositoryId, [repositoryId!]));
  assert.deepEqual(left, []);
});

void test("a list of hosts needs a machine that can hold a session to it", async () => {
  const { world, update } = await linkedWorld();
  await update({ allowedHosts: ["example.com"] });
  const { id } = await start(db, world);
  const bare = await addMachine(db, world.organizationId, world.owner, {
    name: "bare",
    report: { isolation: "process" },
  });
  assert.equal(await claim(db, bare), null);
  assert.match((await sessionOf(db, id)).waitingFor!.text, /container/);
  assert.ok(await claim(db, world.first));
});

void test("neither a token nor an agent may submit a secret as a project administrator", async () => {
  const { world, read } = await linkedWorld();
  const context = web(db, world.owner);
  const input = {
    organizationId: world.organizationId,
    projectId: world.projectId,
    name: "TOKEN",
    value: VALUE,
  };
  const { token } = (await invoke(context, "createAccessToken", {
    name: "Tool",
    access: "write",
    expiresInDays: 7,
  })) as { token: { id: string } };
  for (const surface of ["mcp", "agent", "web"] as const) {
    await assert.rejects(
      invoke(
        {
          ...context,
          principal: {
            userId: world.owner,
            surface,
            tokenId: surface === "agent" ? null : token.id,
            access: "write",
          },
        },
        "putProjectSecret",
        input,
      ),
      { category: "forbidden" },
    );
  }
  assert.deepEqual((await read()).environment.secrets, []);
});

void test("setup uses the linked repository's base even on a different task branch", async () => {
  const { world, put, update } = await linkedWorld();
  await put("TOKEN", { value: VALUE });
  await update({ setupCommand: "make prepare" });
  await start(db, world, { baseBranch: "somebody-elses-branch" });
  const { given } = await run(db, world.first);
  assert.equal(given.repository.baseBranch, "somebody-elses-branch");
  assert.equal(given.repository.setupBranch, "main");
});

void test("a narrower agent scope takes effect before a queued session receives secrets", async () => {
  const { world, put } = await linkedWorld();
  await put("TOKEN", { value: VALUE, scope: "agent" });
  const { id } = await start(db, world);
  await db
    .update(s.agentSession)
    .set({ projectId: world.projectId })
    .where(eq(s.agentSession.id, id));
  await db
    .update(s.agent)
    .set({ projectIds: [] })
    .where(eq(s.agent.id, world.agent.id));
  assert.equal(await claim(db, world.first), null);
  assert.match((await sessionOf(db, id)).waitingFor!.text, /project/);
  const agent = eq(s.agent.id, world.agent.id);
  await db
    .update(s.agent)
    .set({ projectIds: [world.projectId] })
    .where(agent);
  const { given, lease } = await run(db, world.first);
  assert.equal(given.environment.secrets.length, 1);
  await db.update(s.agent).set({ projectIds: [] }).where(agent);
  assert.deepEqual(await secretsFor(db, world.first, lease), []);
});

void test("personal machines get no setup or agent secret unless allowed for the project", async () => {
  const { world, update, put, read } = await linkedWorld();
  const machine = await addMachine(db, world.organizationId, world.owner, {
    personal: true,
  });
  await put("API_KEY", { value: VALUE, scope: "agent" });
  await put("NPM_TOKEN", { value: VALUE });
  await update({ setupCommand: "npm ci", mcpServers: { tracker } });
  await start(db, world);
  const a = await run(db, machine);
  assert.deepEqual(a.given.secretIds, []);
  assert.deepEqual(a.given.environment.secrets, []);
  assert.deepEqual(a.given.environment.mcpServers, {});
  assert.equal(a.given.repository.setupCommand, "npm ci");
  assert.equal(a.given.environment.secretsWithheld, true);
  await update({ allowPersonalMachines: true });
  assert.equal((await read()).environment.allowPersonalMachines, true);
  assert.deepEqual(await secretsFor(db, machine, a.lease), []);
  await a.end("completed");
  await start(db, world);
  const b = await run(db, machine);
  assert.equal(b.given.secretIds.length, 2);
  await update({ allowPersonalMachines: false });
  assert.deepEqual(await secretsFor(db, machine, b.lease), []);
  assert.ok(
    (await audited(world, "project.environment_changed")).some(
      (r) => r.detail?.allowPersonalMachines === true,
    ),
  );
});

void test("a stranger cannot wait on the organization lock to change an environment", async () => {
  const { world } = await linkedWorld();
  const stranger = await addUser(db, "Stranger");
  await db.transaction(async (tx) => {
    await lock(tx, world.organizationId);
    const refused = assert.rejects(
      calls(world, stranger).update({ allowPersonalMachines: true }),
      { category: "forbidden" },
    );
    await Promise.race([
      refused,
      new Promise((_, reject) => {
        setTimeout(
          () => reject(new Error("Blocked by the organization lock")),
          1000,
        ).unref();
      }),
    ]);
  });
});
