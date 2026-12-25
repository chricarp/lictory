import { spawnSync } from "node:child_process";
import { appendFileSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import assert from "node:assert/strict";
import { test } from "node:test";
import { LEFT, marksOf, search, without } from "@lictory/machine/leaks";
import { folder } from "@lictory/machine/test/host.test-helper";
import { finishing } from "@lictory/machine/test/check.test-helper";

finishing();

const value = 'p@ss/word(1)+"x"?';
const marks = marksOf([{ name: "TOKEN", value }]);
const finds = async (text: string | Buffer, some = marks, size = 1 << 16) => {
  const bytes = Buffer.from(text as string);
  const pieces = Array.from(
    { length: Math.ceil(bytes.length / size) },
    (_, i) => bytes.subarray(i * size, (i + 1) * size),
  );
  return (await search(Readable.from(pieces), some)).length > 0;
};
const base64 = (text: string) => Buffer.from(text).toString("base64");

void test("a secret is found in every form that configuration has it in", async () => {
  const url = encodeURIComponent(value);
  for (const text of [
    value,
    `https://x:${url}@git.test/`,
    `https://x:${url.replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}@git.test/`,
    JSON.stringify({ value }),
    base64(value),
    base64(value + "\n"),
    base64(`a:${value}`),
    base64(`ab:${value}`),
    base64(`abc:${value}`),
    Buffer.from(`ab:${value}!`).toString("base64url"),
  ]) {
    assert.equal(await finds(`before ${text} after`), true, text);
    assert.equal(
      await finds(without(Buffer.from(`before ${text} after`), marks)),
      false,
      text,
    );
  }
  assert.equal(await finds("p@ss/word"), false);
});

void test("where two pieces of a stream meet nothing is missed", async () => {
  for (let size = 1; size < 40; size += 3)
    assert.equal(
      await finds(`${"x".repeat(30)}${value}${"y".repeat(30)}`, marks, size),
      true,
    );
});

void test("a key file is found by its own lines, also unpacked, and not by what all of them have", async () => {
  const line =
    "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
  const pem = `-----BEGIN PRIVATE KEY-----\n${line}\n-----END PRIVATE KEY-----\n`;
  const account = JSON.stringify(
    {
      type: "service_account",
      private_key: pem,
      token_uri: "https://oauth2.googleapis.com/token",
      auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
    },
    null,
    2,
  );
  for (const secret of [pem, account, base64(account)]) {
    const some = marksOf([{ name: "KEY", value: secret }]);
    assert.equal(await finds(pem, some), true);
    assert.equal(await finds(account, some), true);
    assert.equal(await finds(account.replace(line, "none"), some), false);
    assert.equal(await finds(pem.replace(line, "none"), some), false);
  }
});

void test("what people set beside their secrets does not stop work that has it", () => {
  for (const plain of [
    "production",
    "postgres",
    "us-east-1",
    "europe-west4",
    "build@acme.example",
    "nexus.acme.example:8443",
    "/etc/ssl/certs/acme-root.pem",
    "https://nexus.acme.example/repository/npm-group/",
    "postgresql://db.acme.example/payments?schema=public",
    "postgres://postgres:postgres@db:5432/test",
    "postgres://app:s3cr3t-pass@127.0.0.1:5432/test",
  ])
    assert.deepEqual(marksOf([{ name: "PLAIN", value: plain }]), [], plain);
  for (const secret of [
    "hunter2-hunter3",
    "https://hooks.example.test/services/T01/B02/a1b2c3d4e5f6a7b8c9d0",
    "https://files.example.test/report?sig=abcdefgh",
    "/K7mDENG/bPxRfiCYEXAMPLEKEY/je7MtGbC",
    "postgres://app:s3cr3t@db.acme.example/payments",
  ])
    assert.notDeepEqual(
      marksOf([{ name: "SECRET", value: secret }]),
      [],
      secret,
    );
});

void test("the login of an address is found without the address", async () => {
  const some = marksOf([
    { name: "PIP_INDEX_URL", value: "https://ci:p%40ss-word-1@pip.test/x" },
  ]);
  assert.equal(await finds("password = p@ss-word-1", some), true);
  assert.equal(await finds("index = https://pip.test/x", some), false);
});

void test("a large file without lines takes no memory to look through", () => {
  const dir = folder();
  const file = join(dir, "disk.img");
  writeFileSync(file, "");
  truncateSync(file, 2 ** 30);
  appendFileSync(file, value);
  const { stdout } = spawnSync(
    "sh",
    ["-c", `ulimit -v 300000; ${LEFT}`, "sh", "", dir],
    {
      input: value,
      encoding: "utf8",
    },
  );
  assert.equal(stdout, `${file}\0`);
});

void test("short values are looked for nowhere", () => {
  assert.deepEqual(
    marksOf([
      { name: "CI", value: "true" },
      { name: "PORT", value: "54321" },
    ]),
    [],
  );
});
