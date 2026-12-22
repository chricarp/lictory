import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { loadSession } from "@lictory/platform/lib/session";
import { earlySessionKey } from "@lictory/platform/lib/early-session";

// The session answer is parsed before any page renders; what an older or
// smaller answer leaves out takes the defaults every page relies on.

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
function answer(body: unknown, status = 200) {
  globalThis.fetch = () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
}

void test("a minimal answer takes the defaults, and a signed-in person's optional fields stay optional", async () => {
  answer({ user: null });
  assert.deepEqual(await loadSession(true), {
    user: null,
    twoFactorRequiredBy: [],
    providers: { google: false, microsoft: false, oidc: false },
    signIn: { password: true, ssoName: null, signUpMode: "invite" },
    attachments: true,
    email: true,
    organizationDeletionGraceDays: 30,
  });

  answer({
    user: {
      id: "u1",
      name: "Ada",
      email: "ada@example.test",
      emailVerified: true,
      handle: null,
    },
    providers: { google: true, microsoft: false },
    signIn: { password: false, ssoName: "Acme SSO" },
    organizationDeletionGraceDays: 7,
  });
  const session = await loadSession(true);
  assert.deepEqual(session.user, {
    id: "u1",
    name: "Ada",
    email: "ada@example.test",
    emailVerified: true,
    handle: null,
    singleKeyShortcuts: true,
    instanceAdmin: false,
    canCreateOrganization: false,
  });
  assert.deepEqual(session.providers, {
    google: true,
    microsoft: false,
    oidc: false,
  });
  assert.deepEqual(session.signIn, {
    password: false,
    ssoName: "Acme SSO",
    signUpMode: "invite",
  });
  assert.equal(session.organizationDeletionGraceDays, 7);
});

void test("an answer of the wrong shape is refused, not half-read", async () => {
  answer({ user: { id: "u1" } });
  await assert.rejects(loadSession(true));
  answer({ user: null, organizationDeletionGraceDays: 0 });
  await assert.rejects(loadSession(true));
  answer({
    user: null,
    signIn: { password: true, ssoName: null, signUpMode: "everyone" },
  });
  await assert.rejects(loadSession(true));
});

// The document sends the first check before the code arrives
// (lib/early-session): the first read takes that answer, once.
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });

void test("the first check takes the document's early answer, later checks fetch", async () => {
  let fetched = 0;
  globalThis.fetch = () => {
    fetched += 1;
    return Promise.resolve(json({ user: null, attachments: false }));
  };
  Object.assign(globalThis, {
    [earlySessionKey]: Promise.resolve(
      json({ user: null, attachments: true, email: false }),
    ),
  });
  const first = await loadSession(true);
  assert.equal(first.email, false);
  assert.equal(fetched, 0);
  const second = await loadSession(true);
  assert.equal(second.attachments, false);
  assert.equal(fetched, 1);
});

void test("an early check lost on the way is sent again", async () => {
  let fetched = 0;
  globalThis.fetch = () => {
    fetched += 1;
    return Promise.resolve(json({ user: null, email: false }));
  };
  const lost = Promise.reject(new TypeError("Failed to fetch"));
  lost.catch(() => undefined);
  Object.assign(globalThis, { [earlySessionKey]: lost });
  const session = await loadSession(true);
  assert.equal(session.email, false);
  assert.equal(fetched, 1);
  assert.equal(Reflect.get(globalThis, earlySessionKey), undefined);
});
