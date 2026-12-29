import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { z } from "zod";
import * as s from "@lictory/core/db/schema";
import { CapabilityError } from "@lictory/core/capabilities/core";
import { listCapabilities } from "@lictory/core/capabilities/registry";
import {
  hiddenProject,
  traces,
  type HiddenProject,
} from "@lictory/core/domain/hidden-project.test-helper";

// For whoever is not in a members-only project it does not exist
// (docs/internals/project-access.md): every operation a person or an agent
// can call, asked by an owner of the organization and by a member, says
// nothing of it, and answers its addresses as it answers one that never
// existed.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_hidden_project_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
let created = false;
let f: HiddenProject;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
  f = await hiddenProject(db);
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

const answer = (call: Promise<unknown>) =>
  call.then(
    (output) => ({ output }),
    (error: unknown) => {
      assert.ok(error instanceof CapabilityError, String(error));
      return { error: error.toJSON(), failed: error.category === "server" };
    },
  );

// What an operation can be asked, from the shape of its input: every id
// field with every hidden id, and the name in every search.
const shapeOf = (input: z.ZodType) =>
  input instanceof z.ZodObject
    ? (input.shape as Record<string, z.ZodType>)
    : {};
const isRequired = (schema: z.ZodType) => !schema.safeParse(undefined).success;
const sample: Record<string, unknown> = {
  key: "HELIO-1",
  topic: "refinement",
  kind: "workItem",
  rules: {},
  sources: [{ kind: "text", title: "Notes", text: "Notes" }],
  after: "now",
  timeoutSeconds: 1,
  generation: 1,
  pages: [],
};

// Reads a file list from the code host, which there is none of here.
const isAskable = (c: { kind: string; name: string }) =>
  c.kind === "query" && c.name !== "getCodePullRequestFiles";

// Asked for everything it lists, with an open id where it needs one.
function inputFor(
  query: { input: z.ZodType },
  open: Record<string, string>,
  // What a search looks for; null: nothing in particular.
  search: string | null = "Heliotrope",
) {
  const input: Record<string, unknown> = {};
  for (const [field, schema] of Object.entries(shapeOf(query.input))) {
    if (field === "organizationId") continue;
    if (field === "query" || field === "q") input[field] = search ?? "";
    else if (isRequired(schema))
      input[field] =
        open[field === "workItemId" ? "itemId" : field] ??
        sample[field] ??
        crypto.randomUUID();
  }
  return input;
}

void test("no operation tells an outsider anything of a members-only project", async () => {
  const found: string[] = [];
  const queries = listCapabilities("web").filter(isAskable);
  for (const userId of [f.olga, f.ben])
    for (const query of queries) {
      const input = inputFor(
        query,
        userId === f.ben ? { ...f.open, agentId: f.bensAgentId } : f.open,
      );
      const said = await answer(f.web(userId)(query.name, input));
      if ("failed" in said && said.failed) found.push(`${query.name} failed`);
      const leaked = traces(f, said, ["Heliotrope", "HELIO-1"]);
      if (leaked.length)
        found.push(
          `${query.name} as ${userId === f.olga ? "owner" : "member"}: ${leaked.join(", ")}`,
        );
    }
  assert.deepEqual(found, []);
});

// Ada made the project and everything in it, and started its sessions.
void test("whoever leaves the project is told nothing of it any more", async () => {
  class Undo extends Error {}
  const found: string[] = [];
  await db
    .transaction(async (tx) => {
      const role = (userId: string, to: string | null) =>
        f.web(f.ada, tx)("setProjectMember", {
          projectId: f.projectId,
          userId,
          role: to,
        });
      await role(f.cleo, "admin");
      await role(f.ada, null);
      for (const status of ["running", "waiting"] as const) {
        await tx
          .update(s.agentSession)
          .set({ status })
          .where(eq(s.agentSession.id, f.ids.sessionId!));
        for (const surface of ["web", "mcp"] as const)
          for (const query of listCapabilities(surface).filter(isAskable)) {
            const ask = f.as({ userId: f.ada, surface, access: "write" }, tx);
            const said = await answer(ask(query.name, inputFor(query, f.open)));
            if ("failed" in said && said.failed)
              found.push(`${query.name} failed`);
            const leaked = traces(f, said, ["Heliotrope", "HELIO-1"]);
            if (leaked.length)
              found.push(`${query.name} (${surface}): ${leaked.join(", ")}`);
          }
      }
      throw new Undo();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Undo)) throw error;
    });
  assert.deepEqual(found, []);
});

// A session's agent reads for everyone who reads the session, so one that
// works in the open project is told nothing of the other, though the person
// it acts for is in it.
void test("a session of another project is told nothing of it either", async () => {
  const found: string[] = [];
  const asked = f.as(f.openSession);
  for (const query of listCapabilities("mcp").filter(isAskable)) {
    const said = await answer(asked(query.name, inputFor(query, f.open, null)));
    if ("failed" in said && said.failed) found.push(`${query.name} failed`);
    const leaked = traces(f, said, ["Heliotrope", "HELIO-1"]);
    if (leaked.length) found.push(`${query.name}: ${leaked.join(", ")}`);
  }
  assert.deepEqual(found, []);
});

type Schema = {
  type?: string;
  const?: unknown;
  enum?: unknown[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  minimum?: number;
  minItems?: number;
  minLength?: number;
  format?: string;
  pattern?: string;
};
const isId = (field: string) =>
  /^(id|.+Ids?)$/.test(field) &&
  !["organizationId", "mutationId", "clientMessageId"].includes(field);
const aliases: Record<string, string> = {
  itemId: "workItemId",
  parentId: "workItemId",
  toId: "workItemId",
  fromId: "workItemId",
  homeProjectId: "projectId",
  reportingChannelId: "channelId",
};
const nameOf = (field: string) => field.replace(/Ids$/, "Id");

// What a field must say to be taken.
const written: Record<string, unknown> = {
  color: "blue",
  emoji: "👍",
  at: "09:00",
  timezone: "Europe/Rome",
  url: "https://example.com/hook",
  text: "Text",
  rules: {},
  watching: true,
  slackChannelId: "C0123456789",
  from: 1,
  to: 2,
  sources: [{ title: "Notes", text: "Notes" }],
};
// And what an operation needs besides.
const besides: Record<string, Record<string, unknown>> = {
  setBudget: { limitUsd: 10 },
  proposePageChange: { markdown: "Text" },
  setNotificationPreferences: {
    scope: "project",
    rules: [{ kind: "assigned", inApp: true, email: false }],
  },
  setOrganizationBrandColor: { color: "#112233" },
};
// One of several names is enough.
const oneOf: Record<string, string[]> = {
  previewPageMerge: ["pullRequestId", "branchId", "fromBranchId"],
  listAttachments: ["workItemId", "pageId", "channelId"],
  startAttachmentUpload: ["workItemId", "pageId", "channelId"],
  listContextPages: ["teamId", "iterationId"],
};

// An input of this shape: `chosen` gives the id fields their ids.
function build(
  schema: Schema,
  field: string,
  chosen: (field: string) => string,
): unknown {
  const options = (schema.anyOf ?? schema.oneOf)?.filter(
    (o) => o.type !== "null",
  );
  if (options)
    return build(
      options.find((o) => o.type !== "string") ?? options[0]!,
      field,
      chosen,
    );
  if (field in written) return written[field];
  if (isId(field) && schema.type !== "array" && schema.type !== "object")
    return chosen(nameOf(field));
  if ("const" in schema) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.properties)
    return Object.fromEntries(
      Object.entries(schema.properties)
        .filter(
          ([name]) =>
            name !== "organizationId" &&
            (isId(name) || schema.required?.includes(name)),
        )
        .map(([name, of]) => [name, build(of, name, chosen)]),
    );
  if (schema.type === "array")
    return isId(field) || schema.minItems
      ? [build(schema.items ?? {}, nameOf(field), chosen)]
      : [];
  if (schema.type === "boolean") return true;
  if (schema.type === "number" || schema.type === "integer")
    return Math.max(1, schema.minimum ?? 1);
  if (schema.type === "object") return {};
  if (schema.format === "date" || /date|startsAt|endsAt/i.test(field))
    return "2026-12-01";
  return "x".repeat(Math.max(3, schema.minLength ?? 0));
}

const withoutIds = (said: unknown) =>
  JSON.stringify(said)
    .replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g, "<id>")
    .replace(/l[a-z]t_[\w-]+/g, "<token>")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>");

void test(
  "every operation answers a hidden address as one that never existed",
  { timeout: 300_000 },
  async () => {
    class Undo extends Error {}
    const found: string[] = [];
    const notTaken: string[] = [];
    let asked = 0;
    let refused = 0;
    const ask = async (
      operation: ReturnType<typeof listCapabilities>[number],
    ) => {
      const schema = z.toJSONSchema(operation.input, {
        io: "input",
        unrepresentable: "any",
      }) as Schema;
      const fields = new Set<string>();
      build(schema, "", (field) => (fields.add(field), "x"));
      // One id at a time hidden, the others open, and then all of them.
      for (const field of [...fields, null]) {
        const name = aliases[field ?? ""] ?? field ?? "";
        const hiddenIds = f.ids[name]
          ? [f.ids[name]]
          : field
            ? [f.ids.projectId!, f.ids.workItemId!]
            : [""];
        const never = crypto.randomUUID();
        const say = async (hidden: string) => {
          const input = build(schema, "", (each) => {
            const key = aliases[each] ?? each;
            if (each === field || field === null)
              return hidden === never
                ? never
                : hidden || (f.ids[key] ?? f.ids.workItemId!);
            return (
              (f.open as Record<string, string>)[
                key === "workItemId" ? "itemId" : key
              ] ?? never
            );
          }) as Record<string, unknown>;
          const only = oneOf[operation.name] ?? [];
          for (const each of only)
            if (each !== (field && only.includes(field) ? field : only[0]))
              delete input[each];
          if ("fromBranchId" in input) {
            delete input.pullRequestId;
            input.branchId = f.open.pageId;
          }
          let said: unknown;
          await db
            .transaction(async (tx) => {
              said = await answer(
                f.web(f.olga, tx)(operation.name, {
                  ...input,
                  ...besides[operation.name],
                }),
              );
              throw new Undo();
            })
            .catch((error: unknown) => {
              if (!(error instanceof Undo)) throw error;
            });
          return said;
        };
        const nobody = withoutIds(await say(never));
        if (nobody.includes('"error"')) refused++;
        if (/"category":"server"|"issues":|The input is invalid/.test(nobody))
          notTaken.push(`${operation.name}(${field ?? "all"}): ${nobody}`);
        for (const id of hiddenIds) {
          asked++;
          const said = withoutIds(await say(id));
          if (said !== nobody)
            found.push(
              `${operation.name}(${field ?? "all"}): ${said}\n  ≠ ${nobody}`,
            );
        }
      }
    };
    const waiting = [...listCapabilities("web")];
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let next; (next = waiting.shift());) await ask(next);
      }),
    );
    // An input the operation does not take proves nothing.
    assert.deepEqual(notTaken, []);
    assert.ok(
      asked > 200 && refused > 100,
      `${asked} asked, ${refused} refused`,
    );
    assert.deepEqual(found, []);
  },
);

void test("the project's members read all of it", async () => {
  const workspace = await f.web(f.cleo)("getWorkspace");
  assert.ok(traces(f, workspace).includes("projectId"));
  const item = await f.web(f.cleo)("getWorkItem", {
    workItemId: f.ids.workItemId,
  });
  assert.ok(traces(f, item).includes("threadId"));
});
