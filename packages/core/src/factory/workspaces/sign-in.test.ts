import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import { WebSocket } from "ws";
import * as s from "@lictory/core/db/schema";
import { connectModel } from "@lictory/core/gateway/connections";
import { addWorld } from "@lictory/core/factory/machines/machines.test-helper";
import { workspaceFixture } from "@lictory/core/factory/workspaces/workspace.test-helper";
import { workspaceServer } from "@lictory/core/factory/workspaces/server";
import { startSignIn } from "@lictory/core/factory/workspaces/sign-in";
import {
  NODE_API,
  tunnelFrames as f,
} from "@lictory/machine-protocol/protocol";
import { frame } from "@lictory/machine-protocol/workspaces";
import { signInResult } from "@lictory/machine-protocol/sign-ins";
import {
  eventually,
  finishing,
  onTestFinished,
} from "@lictory/machine/test/check.test-helper";
import { folder } from "@lictory/machine/test/host.test-helper";
import { vendors } from "@lictory/machine/test/vendors.test-helper";
const { db, hub, login, setup } = await workspaceFixture(
  process.env.SCHEMA_TEST_DATABASE_URL,
);

finishing();
async function open() {
  const { world, person, node, credential } = await setup();
  const { id: connectionId } = await connectModel(db, person.userId, {
    organizationId: person.organizationId,
    personal: true,
    name: "My plan",
    provider: "plan",
    codingTool: "claude",
  });
  const who = { ...person, connectionId, runnerId: node.id };
  // Plan sign-in also works without a workspace domain.
  const site = { ...hub, domain: undefined };
  const server = workspaceServer(
    site,
    async (headers) =>
      headers.has("cookie")
        ? { session: { id: headers.get("cookie")! } }
        : null,
    (_, res) => res.end(),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const path = async () => (await startSignIn(site, who)).path;
  function dial(
    path: string,
    cookie: string = person.loginId,
    origin = site.platform,
  ) {
    const ws = new WebSocket(url + path, {
      headers: { cookie, origin, host: "localhost" },
    });
    onTestFinished(() => ws.terminate());
    let printed = "";
    ws.on("error", () => undefined);
    const result = new Promise<ReturnType<typeof signInResult.parse>>(
      (resolve) =>
        ws.on("message", (data: Buffer, binary) => {
          if (binary) printed += data.toString();
          else resolve(signInResult.parse(JSON.parse(data.toString())));
        }),
    );
    return { ws, result, read: () => printed };
  }
  async function machine() {
    const socket = new WebSocket(url + NODE_API + "/tunnel", {
      headers: { authorization: "Bearer " + credential },
    });
    onTestFinished(() => socket.terminate());
    await once(socket, "open");
    const seen: Buffer[] = [];
    socket.on("message", (data: Buffer) => seen.push(data));
    const next = async (type: number) => {
      await eventually(() => assert.ok(seen.some((d) => d[0] === type)));
      const data = seen.splice(
        seen.findIndex((d) => d[0] === type),
        1,
      )[0]!;
      return { id: data.readUInt32BE(1), body: data.subarray(5).toString() };
    };
    return { socket, seen, next };
  }
  return { who, world, site, dial, path, machine, url, credential };
}

void test("a terminal needs its owner's exact login, origin, machine and single-use address", async () => {
  const { who, world, site, dial, path, machine } = await open();
  const other = await addWorld(db);
  await assert.rejects(
    startSignIn(site, {
      ...who,
      userId: world.ada,
      loginId: await login(world.ada),
    }),
  );
  await assert.rejects(startSignIn(site, { ...who, runnerId: other.first.id }));
  const at = await machine();
  const target = await path();
  for (const page of [
    dial(target, await login(who.userId)),
    dial(target, who.loginId, "https://other.example.test"),
    dial(target, ""),
    dial(target + "/more"),
  ])
    await eventually(() => assert.equal(page.ws.readyState, WebSocket.CLOSED));
  assert.equal(at.seen.length, 0);
  const first = dial(target);
  await at.next(f.signIn);
  const replay = dial(target);
  await eventually(() => assert.equal(replay.ws.readyState, WebSocket.CLOSED));
  first.ws.close();
  await at.next(f.reset);
  const second = dial(await path());
  await at.next(f.signIn);
  at.socket.terminate();
  assert.ok((await second.result).problem);
  assert.ok((await dial(await path()).result).problem);
});

void test("only the program and the person get the terminal bytes", async () => {
  const { dial, path, machine, who } = await open();
  const at = await machine();
  const logs: string[] = [];
  const capture = (...args: unknown[]) => {
    logs.push(format(...args));
    return true;
  };
  const intercept = (target: object, key: string) => {
    const original = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, value: capture });
    return () => {
      if (original) Object.defineProperty(target, key, original);
      else Reflect.deleteProperty(target, key);
    };
  };
  const restore = [
    intercept(process.stdout, "write"),
    intercept(process.stderr, "write"),
    ...["log", "error", "warn", "info", "debug"].map((key) =>
      intercept(console, key),
    ),
  ];
  try {
    const page = dial(await path());
    const opened = await at.next(f.signIn);
    assert.deepEqual(JSON.parse(opened.body), {
      connectionId: who.connectionId,
      tool: "claude",
    });
    at.socket.send(frame(f.data, opened.id, "PRINTED-7f3a91-link"));
    await eventually(() => assert.equal(page.read(), "PRINTED-7f3a91-link"));
    page.ws.send("TYPED-5c20de-code");
    assert.equal((await at.next(f.data)).body, "TYPED-5c20de-code");
    at.socket.send(frame(f.head, opened.id, "PRINTED-7f3a91-link"));
    assert.ok((await page.result).problem);
    await at.next(f.reset);
  } finally {
    for (const reset of restore) reset();
  }
  assert.doesNotMatch(logs.join("\n"), /7f3a91|5c20de/);
  const tables = await db.execute<{ name: string }>(
    sql`select table_name as name from information_schema.tables where table_schema='public'`,
  );
  assert.ok(tables.length > 40);
  for (const { name } of tables) {
    const found = await db.execute(
      sql`select 1 from ${sql.identifier(name)} t where t::text like '%7f3a91%' or t::text like '%5c20de%'`,
    );
    assert.equal(found.length, 0, name);
  }
});

for (const lost of ["login", "member", "plan"])
  void test("closing the sign-in terminal after loss of " + lost, async () => {
    const { who, dial, path, machine } = await open();
    const at = await machine();
    const page = dial(await path());
    const { id } = await at.next(f.signIn);
    if (lost === "login")
      await db.delete(s.session).where(eq(s.session.id, who.loginId));
    if (lost === "member")
      await db.delete(s.member).where(eq(s.member.userId, who.userId));
    if (lost === "plan")
      await db
        .update(s.modelConnection)
        .set({ enabled: false })
        .where(eq(s.modelConnection.id, who.connectionId));
    assert.equal((await at.next(f.reset)).id, id);
    assert.ok((await page.result).problem);
  });

void test("a person signs in to the coding tool with a code", async () => {
  const { url, who, dial, path, credential } = await open();
  const dir = folder();
  vendors(dir);
  const child = spawn(
    "node",
    [
      "--import",
      "tsx",
      "apps/machine/scripts/test-sign-in-tunnel.ts",
      url,
      dir,
      who.runnerId,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const ended = once(child, "exit");
  onTestFinished(() => child.kill("SIGTERM"));
  child.stdin.end(credential);
  let page = dial(await path());
  await eventually(async () => {
    if (page.ws.readyState === WebSocket.CLOSED) page = dial(await path());
    assert.match(page.read(), /Paste code here/);
  }, 10000);
  page.ws.send("code-mika\r");
  assert.deepEqual(await page.result, {
    account: "mika@example.test",
    problem: null,
  });
  child.kill("SIGTERM");
  assert.equal((await ended)[0], 0);
});
