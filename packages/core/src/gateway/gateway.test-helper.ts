import { desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import type { Database } from "@lictory/core/domain/service";
import { factoryWrite } from "@lictory/core/factory/store";
import {
  grantModelAccess,
  type ModelAccess,
} from "@lictory/core/gateway/grant";
import { encryptSecret } from "@lictory/core/gateway/providers";
import type { ModelWire } from "@lictory/machine-protocol/profiles";

// An organization with one machine, and what a claim does for a session, so
// that the gateway is tested against real rows.

// A migrated database of its own. Model servers in tests listen on loopback.
export async function openDatabase(
  adminUrl = "postgresql://lictory:lictory@localhost:5432/postgres",
) {
  process.env.DELIVERY_CREDENTIALS_KEY ??= "gateway-test-key-0123456789abcdef";
  process.env.PLATFORM_URL ??= "https://lictory.example.test";
  process.env.MODELS_ALLOW_PRIVATE_NETWORKS = "true";
  const name = `lictory_gateway_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await admin`CREATE DATABASE ${admin(name)}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const client = postgres(url.toString(), {
    max: 8,
    onnotice: () => undefined,
  });
  const db: Database = drizzle(client, { schema: s });
  await migrate(db, { migrationsFolder: "drizzle" });
  return {
    db,
    url: url.toString(),
    async close() {
      await client.end();
      await admin`DROP DATABASE ${admin(name)}`;
      await admin.end();
    },
  };
}

// Three dollars a million in, 30 cents cached, 15 out.
export const price = {
  input: 3_000_000,
  cachedInput: 300_000,
  output: 15_000_000,
};
export const SECRET = "sk-the-company-key-0123456789";
const code = () => crypto.randomUUID().replaceAll("-", "").slice(0, 10);

export async function addUser(db: Database, name: string) {
  const id = crypto.randomUUID();
  await db.insert(s.user).values({ id, name, email: `${id}@example.test` });
  return id;
}
export async function addProject(
  db: Database,
  organizationId: string,
  name: string,
  createdById: string,
) {
  const id = crypto.randomUUID();
  await db.insert(s.project).values({
    visibility: "organization",
    id,
    organizationId,
    name,
    slug: `p${code()}`,
    key: `P${code().toUpperCase().slice(0, 8)}`,
    createdById,
  });
  return id;
}
export async function addMachine(
  db: Database,
  organizationId: string,
  createdById: string,
) {
  const id = crypto.randomUUID();
  const harness = (name: "claude" | "codex" | "opencode") => ({
    id: name,
    version: "1",
  });
  await db.insert(s.runner).values({
    id,
    organizationId,
    name: "Forge machine",
    credentialHash: code(),
    credentialPrefix: code(),
    createdById,
    isolation: "container",
    maxSessions: 100,
    protocol: 2,
    report: {
      protocol: 2,
      version: "1",
      engineVersion: "1",
      hostname: "forge",
      os: "linux",
      arch: "x64",
      cpus: 8,
      memoryMb: 1,
      freeMemoryMb: 1,
      freeDiskMb: 1,
      slots: 100,
      isolation: "container",
      harnesses: [harness("claude"), harness("codex"), harness("opencode")],
    },
  });
  return id;
}

export async function addShop(db: Database) {
  const [owner, ada, bo] = await Promise.all([
    addUser(db, "Olivia Owner"),
    addUser(db, "Ada"),
    addUser(db, "Bo"),
  ]);
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Workspace",
    slug: `org-${organizationId.slice(0, 8)}`,
    createdAt: new Date(),
  });
  for (const [userId, role] of [
    [owner, "owner"],
    [ada, "member"],
    [bo, "member"],
  ] as const)
    await db.insert(s.member).values({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role,
      createdAt: new Date(),
    });
  return {
    owner,
    ada,
    bo,
    organizationId,
    projectId: await addProject(db, organizationId, "Payments", owner),
    runnerId: await addMachine(db, organizationId, owner),
  };
}
export type Shop = Awaited<ReturnType<typeof addShop>>;

const providers = {
  "anthropic-messages": "anthropic",
  "openai-responses": "openai",
  "openai-chat": "self-hosted",
} as const;
const harnesses = {
  "anthropic-messages": "claude-code",
  "openai-responses": "codex",
  "openai-chat": "opencode",
} as const;

// Straight into the table: nobody is asked whether it works.
export async function addConnection(
  db: Database,
  shop: Shop,
  baseUrl: string | null,
  wire: ModelWire = "anthropic-messages",
  over: Partial<typeof s.modelConnection.$inferInsert> = {},
) {
  const id = crypto.randomUUID();
  const { secret = SECRET, ...rest } = over;
  await db.insert(s.modelConnection).values({
    id,
    organizationId: shop.organizationId,
    name: `Models ${code()}`,
    provider: providers[wire],
    wires: [wire],
    baseUrl,
    models: [{ id: "big", price }, { id: "small", price }, { id: "other" }],
    createdById: shop.owner,
    ...rest,
    secret: secret && encryptSecret({ id, ...shop }, secret),
  });
  return id;
}
export async function addAgent(
  db: Database,
  shop: Shop,
  over: Partial<typeof s.agent.$inferInsert> = {},
) {
  const [row] = await db
    .insert(s.agent)
    .values({
      id: crypto.randomUUID(),
      organizationId: shop.organizationId,
      handle: `a${code()}`,
      name: "Forge",
      ownerId: shop.owner,
      createdById: shop.owner,
      kind: "runner",
      harness: "claude-code",
      shared: true,
      ...over,
    })
    .returning();
  return row!;
}

type SessionOver = Partial<typeof s.agentSession.$inferInsert>;
// A session, claimed by the machine, and what it got for its model.
export async function claim(
  db: Database,
  shop: Shop,
  agent: typeof s.agent.$inferSelect,
  over: SessionOver = {},
  hostsLimited = false,
) {
  const sessionId = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  const requestedById = over.requestedById ?? shop.owner;
  await db.insert(s.agentSession).values({
    id: sessionId,
    organizationId: shop.organizationId,
    agentId: agent.id,
    runnerId: shop.runnerId,
    projectId: shop.projectId,
    title: "Fix the rounding",
    prompt: "Totals are off by a cent.",
    status: "running",
    steeredBy: [],
    ...over,
    requestedById,
  });
  await db.insert(s.sessionAttempt).values({
    id: attemptId,
    organizationId: shop.organizationId,
    sessionId,
    generation: 1,
    runnerId: shop.runnerId,
    state: "running",
    reason: "start",
    leaseHash: code(),
    leaseExpiresAt: new Date(Date.now() + 90_000),
    deadline: new Date(Date.now() + 3_600_000),
    inputCursor: 0,
    prompted: 0,
    inputAcked: 0,
  });
  const access = await factoryWrite(db, shop.organizationId, (tx) =>
    grantModelAccess(tx, {
      organizationId: shop.organizationId,
      sessionId,
      attemptId,
      agent,
      requestedById,
      hostsLimited,
    }),
  );
  return { sessionId, attemptId, access };
}
export function keyOf(access: ModelAccess) {
  if (!("key" in access)) throw new Error(JSON.stringify(access));
  return access.key;
}
export function waitOf(access: ModelAccess) {
  if (!("wait" in access)) throw new Error("It did not have to wait.");
  return access.wait;
}
export async function openAttempt(
  db: Database,
  shop: Shop,
  url: string,
  wire: ModelWire = "anthropic-messages",
  over: {
    connection?: Partial<typeof s.modelConnection.$inferInsert>;
    model?: string;
    hostsLimited?: boolean;
  } = {},
) {
  const connectionId = await addConnection(
    db,
    shop,
    url,
    wire,
    over.connection,
  );
  const agent = await addAgent(db, shop, {
    harness: harnesses[wire],
    model: over.model ?? "big",
    modelConnectionId: connectionId,
  });
  const claimed = await claim(db, shop, agent, {}, over.hostsLimited);
  return { ...claimed, agent, connectionId, key: keyOf(claimed.access) };
}

export const recordsOf = (db: Database, sessionId: string) =>
  db
    .select()
    .from(s.usageRecord)
    .where(eq(s.usageRecord.sessionId, sessionId))
    .orderBy(desc(s.usageRecord.createdAt));
export async function until<T>(
  read: () => Promise<T> | T,
  good: (value: T) => boolean,
): Promise<T> {
  for (let i = 0; ; i++) {
    const value = await read();
    if (good(value) || i > 200) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
