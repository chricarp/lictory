import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

import {
  announce,
  settleSignupWebhooks,
  signupPayload,
  signupSignature,
} from "@lictory/core/lib/signup-webhook";

type Received = { headers: IncomingHttpHeaders; body: string };
const received: Received[] = [];
// Status codes the receiver answers with, in order; then 204.
let answers: number[] = [];
const server = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
  request.on("end", () => {
    received.push({ headers: request.headers, body });
    response.statusCode = answers.shift() ?? 204;
    response.end();
  });
});
let url = "";

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
});
after(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function deliveries(run: () => void) {
  received.length = 0;
  run();
  await settleSignupWebhooks();
  return [...received];
}

// What a receiver does (apps/docs/content/docs/self-hosting/signup-webhook.mdx).
function verifies(secret: string, header: string, body: string) {
  const parts = Object.fromEntries(
    header.split(",").map((part) => part.split("=", 2)),
  ) as Record<string, string>;
  const expected = createHmac("sha256", secret)
    .update(`${parts.t}.${body}`)
    .digest("hex");
  return parts.v1 === expected;
}

void test("the payload holds the event type, time, id and identifiers only", () => {
  const now = new Date("2026-12-01T09:30:00.000Z");
  assert.deepEqual(
    JSON.parse(signupPayload({ type: "user.created", userId: "u1" }, now, "a")),
    {
      id: "evt_a",
      type: "user.created",
      created_at: "2026-12-01T09:30:00.000Z",
      data: { user_id: "u1" },
    },
  );
  assert.deepEqual(
    (
      JSON.parse(
        signupPayload(
          { type: "workspace.created", workspaceId: "o1", userId: "u1" },
          now,
          "b",
        ),
      ) as { data: unknown }
    ).data,
    { workspace_id: "o1", user_id: "u1" },
  );
  const first = JSON.parse(
    signupPayload({ type: "user.created", userId: "u1" }),
  ) as { id: string };
  const second = JSON.parse(
    signupPayload({ type: "user.created", userId: "u1" }),
  ) as { id: string };
  assert.notEqual(first.id, second.id);
});

void test("the signature is t=<seconds>,v1=<hex HMAC-SHA256 of '<t>.<body>'>", () => {
  const body = '{"type":"user.created"}';
  const signature = signupSignature("s3cret", 1764581400, body);
  assert.equal(
    signature,
    `t=1764581400,v1=${createHmac("sha256", "s3cret").update(`1764581400.${body}`).digest("hex")}`,
  );
  assert.ok(verifies("s3cret", signature, body));
  assert.ok(!verifies("other", signature, body));
  assert.ok(!verifies("s3cret", signature, `${body} `));
});

void test("unset or blank URL: nothing is sent", async () => {
  assert.deepEqual(
    await deliveries(() => {
      announce({ type: "user.created", userId: "u1" }, {});
      announce(
        { type: "workspace.created", workspaceId: "o1" },
        { LICTORY_SIGNUP_WEBHOOK_URL: "  " },
      );
    }),
    [],
  );
});

void test("a configured URL receives both events, signed with the secret", async () => {
  const environment = {
    LICTORY_SIGNUP_WEBHOOK_URL: url,
    LICTORY_SIGNUP_WEBHOOK_SECRET: "s3cret",
  };
  const sent = await deliveries(() => {
    announce({ type: "user.created", userId: "u1" }, environment);
    announce(
      { type: "workspace.created", workspaceId: "o1", userId: "u1" },
      environment,
    );
  });
  assert.deepEqual(
    sent.map(({ body }) => (JSON.parse(body) as { type: string }).type).sort(),
    ["user.created", "workspace.created"],
  );
  for (const { headers, body } of sent) {
    assert.equal(headers["content-type"], "application/json");
    assert.ok(verifies("s3cret", String(headers["lictory-signature"]), body));
  }
});

void test("without a secret, deliveries are unsigned", async () => {
  const [sent] = await deliveries(() =>
    announce(
      { type: "user.created", userId: "u1" },
      { LICTORY_SIGNUP_WEBHOOK_URL: url },
    ),
  );
  assert.ok(sent);
  assert.equal(sent.headers["lictory-signature"], undefined);
});

void test("server errors are retried with the same event id; refusals and unreachable hosts end quietly", async () => {
  const environment = { LICTORY_SIGNUP_WEBHOOK_URL: url };
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (message: string) => void warnings.push(message);
  try {
    answers = [503, 500];
    const retried = await deliveries(() =>
      announce({ type: "user.created", userId: "u1" }, environment, [0, 0]),
    );
    assert.equal(retried.length, 3);
    assert.equal(new Set(retried.map(({ body }) => body)).size, 1);
    assert.deepEqual(warnings, []);

    answers = [400];
    const refused = await deliveries(() =>
      announce({ type: "user.created", userId: "u1" }, environment, [0, 0]),
    );
    assert.equal(refused.length, 1);

    // Credentials in the URL become Basic authentication.
    const [authenticated] = await deliveries(() =>
      announce(
        { type: "user.created", userId: "u1" },
        { LICTORY_SIGNUP_WEBHOOK_URL: url.replace("//", "//hook:p%40ss@") },
      ),
    );
    assert.equal(
      authenticated?.headers.authorization,
      `Basic ${Buffer.from("hook:p@ss").toString("base64")}`,
    );

    // A port nobody listens on.
    const closed = createServer();
    await new Promise<void>((resolve) =>
      closed.listen(0, "127.0.0.1", resolve),
    );
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    assert.doesNotThrow(() =>
      announce(
        { type: "user.created", userId: "u1" },
        { LICTORY_SIGNUP_WEBHOOK_URL: `http://user:pw@127.0.0.1:${port}/x` },
        [0],
      ),
    );
    assert.doesNotThrow(() =>
      announce(
        { type: "user.created", userId: "u1" },
        { LICTORY_SIGNUP_WEBHOOK_URL: "not a url" },
      ),
    );
    await settleSignupWebhooks();
  } finally {
    console.warn = warn;
    answers = [];
  }
  // The host only: never the path, the credentials or the secret.
  assert.equal(warnings.length, 3);
  assert.match(warnings[0]!, /HTTP 400/);
  assert.match(warnings[1]!, /not an http\(s\) URL/);
  assert.match(warnings[2]!, /network error/);
  for (const warning of warnings) assert.doesNotMatch(warning, /pw|\/x|\/hook/);
});
