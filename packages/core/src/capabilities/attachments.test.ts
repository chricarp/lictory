import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { noEffects, type Principal } from "@lictory/core/capabilities/core";
import { invoke } from "@lictory/core/capabilities/registry";
import {
  hiddenProject,
  traces,
  type HiddenProject,
} from "@lictory/core/domain/hidden-project.test-helper";

// A file is read by whoever reads what it is attached to
// (docs/internals/project-access.md).

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_attachment_test_${crypto.randomUUID().replaceAll("-", "")}`;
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

const storage = {
  presignUpload: () => Promise.resolve("https://storage.example.test/upload"),
  presignDownload: () =>
    Promise.resolve("https://storage.example.test/download"),
  stat: () => Promise.resolve({ size: 3, contentType: "application/pdf" }),
  copy: () => Promise.resolve(),
  delete: () => Promise.resolve(),
};
const call = (
  principal: Principal,
  name: string,
  input: Record<string, unknown>,
) =>
  invoke(
    { db, principal, effects: noEffects, storage: () => storage },
    name,
    input,
  );
// What the caller is told, whether it is an answer or a refusal.
const told = (
  principal: Principal,
  name: string,
  input: Record<string, unknown>,
) =>
  call(principal, name, input).then(
    (answer) => ({ answer }),
    (error: { code?: string; message?: string }) => ({
      code: error.code,
      message: error.message,
    }),
  );

void test("an outsider's file requests answer as for files and items that never existed", async () => {
  const { organizationId } = f;
  const [file] = await db
    .insert(s.fileObject)
    .values({
      organizationId,
      projectId: f.projectId,
      workItemId: f.ids.workItemId,
      objectKey: `organizations/${organizationId}/plan`,
      filename: "Heliotrope plan.pdf",
      mimeType: "application/pdf",
      size: 3,
      createdById: f.ada,
      readyAt: new Date(),
    })
    .returning({ id: s.fileObject.id });
  const requests = (fileId: string, workItemId: string) =>
    [
      ["getAttachmentDownloadUrl", { fileId }],
      ["removeAttachment", { organizationId, id: fileId }],
      ["finishAttachmentUpload", { organizationId, id: fileId }],
      ["listAttachments", { organizationId, workItemId }],
      [
        "startAttachmentUpload",
        {
          organizationId,
          workItemId,
          filename: "notes.pdf",
          mimeType: "application/pdf",
          size: 3,
        },
      ],
    ] as const;
  const outsiders: Principal[] = [
    { userId: f.olga, surface: "web" },
    { userId: f.ben, surface: "web" },
    // Ada's agent at work in the open project.
    f.openSession,
  ];
  for (const principal of outsiders) {
    const real = requests(file!.id, f.ids.workItemId!);
    const none = requests(crypto.randomUUID(), crypto.randomUUID());
    for (const [index, [name, input]] of real.entries()) {
      const answer = await told(principal, name, input);
      assert.deepEqual(answer, await told(principal, name, none[index]![1]));
      assert.ok("code" in answer, name);
      assert.deepEqual(traces(f, answer), []);
    }
  }
  // Its members read it.
  for (const userId of [f.ada, f.cleo]) {
    const member: Principal = { userId, surface: "web" };
    assert.ok(
      await call(member, "getAttachmentDownloadUrl", { fileId: file!.id }),
    );
    assert.match(
      JSON.stringify(
        await call(member, "listAttachments", {
          organizationId,
          workItemId: f.ids.workItemId,
        }),
      ),
      /Heliotrope plan/,
    );
  }
});
