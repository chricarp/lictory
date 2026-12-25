import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deepLinkFromArgv,
  originForHost,
  parseDeepLink,
  serverForLink,
} from "./deep-link";
import {
  parseServerAddress,
  probeServer,
  redirectRefusal,
  readProbe,
  type ProbeFetch,
} from "./server-address";
import {
  addServer,
  emptyServers,
  initials,
  moveServer,
  nameFromOrganization,
  normalizeServers,
  partitionFor,
  removeServer,
  runnerServers,
  serverForShortcut,
  serverLabel,
  updateServer,
} from "./servers";

const now = new Date("2026-11-24T10:00:00Z");

void test("a typed address becomes a server origin", () => {
  assert.deepEqual(parseServerAddress(" lictory.example.com "), {
    ok: true,
    origin: "https://lictory.example.com",
    insecure: false,
  });
  assert.deepEqual(
    parseServerAddress("https://Lictory.Example.com:8443/acme/inbox?x#y"),
    { ok: true, origin: "https://lictory.example.com:8443", insecure: false },
  );
  assert.deepEqual(parseServerAddress("localhost:3000"), {
    ok: true,
    origin: "http://localhost:3000",
    insecure: false,
  });
  assert.deepEqual(parseServerAddress("http://lictory.internal"), {
    ok: true,
    origin: "http://lictory.internal",
    insecure: true,
  });
  for (const input of [
    "",
    "   ",
    "ftp://lictory.example.com",
    "https://admin:pw@lictory.example.com",
    "lictory example.com",
    "https://",
  ]) {
    const result = parseServerAddress(input);
    assert.equal(result.ok, false, input);
  }
  // Nor is the token of a pasted invitation repeated.
  const pasted = parseServerAddress("https://a.example:x/invite#token=secret");
  assert.doesNotMatch(pasted.ok ? "" : pasted.error, /secret/);
  // The message names both schemes the form accepts.
  assert.deepEqual(parseServerAddress("ftp://lictory.example.com"), {
    ok: false,
    error: "A server address starts with https:// (or http://), not ftp://.",
  });
});

const lictoryBody = {
  user: null,
  providers: { google: false, microsoft: false, oidc: true },
  signIn: { password: true, ssoName: "Acme SSO", signUpMode: "invite" },
};

void test("a server is Lictory when its session endpoint answers like one", () => {
  const response = {
    status: 200,
    url: "https://lictory.example.com/api/session",
    contentType: "application/json; charset=utf-8",
    body: lictoryBody,
  };
  assert.deepEqual(readProbe("https://lictory.example.com", response), {
    ok: true,
    origin: "https://lictory.example.com",
    insecure: false,
    product: "lictory",
    moved: false,
  });
  // A redirect to the canonical address is followed.
  assert.deepEqual(
    readProbe("http://lictory.example.com", {
      ...response,
      url: "https://app.lictory.example.com/api/session",
    }),
    {
      ok: true,
      origin: "https://app.lictory.example.com",
      insecure: false,
      product: "lictory",
      moved: false,
    },
  );
  for (const wrong of [
    { ...response, status: 404 },
    { ...response, contentType: "text/html" },
    { ...response, body: { user: null } },
    { ...response, body: [] },
  ])
    assert.equal(readProbe("https://lictory.example.com", wrong), null);
  const down = readProbe("https://lictory.example.com", {
    ...response,
    status: 502,
  });
  assert.match(down && !down.ok ? down.error : "", /HTTP 502/);
});

void test("a redirect is refused when it is less safe than what was typed", () => {
  for (const [from, to, why] of [
    ["https://a.example/x", "http://a.example/x", /unencrypted/],
    ["https://a.example/x", "http://localhost:3000/x", /unencrypted/],
    ["http://a.example/x", "http://127.0.0.1:3000/x", /this computer/],
    ["https://a.example/x", "https://localhost:3000/x", /this computer/],
    ["http://localhost:3000/x", "http://10.0.0.5:3000/x", /Enter that address/],
    ["http://a.example/x", "http://b.example/x", /Enter that address/],
    ["http://a.example/x", "file:///etc/hosts", /unencrypted/],
  ] as const)
    assert.match(
      redirectRefusal(from, to)?.message ?? "",
      why,
      `${from} ${to}`,
    );
  for (const [from, to] of [
    ["http://a.example/x", "https://a.example/x"],
    ["https://a.example/x", "https://b.example/x"],
    ["http://a.example/x", "http://a.example/y"],
    ["http://localhost:3000/x", "http://127.0.0.1:3000/x"],
  ] as const)
    assert.equal(redirectRefusal(from, to), null, `${from} ${to}`);
});

void test("probing reports unreachable and silent servers", async () => {
  const unreachable: ProbeFetch = () =>
    Promise.reject(new Error("net::ERR_NAME_NOT_RESOLVED"));
  const result = await probeServer("https://nowhere.example", unreachable);
  assert.equal(result.ok, false);
  // Plain words with the next step; the code is a detail, not the message.
  assert.equal(
    !result.ok ? result.error : "",
    "No server named nowhere.example could be found. Check the address. On a company network, connect to it or its VPN.",
  );
  assert.equal(!result.ok ? result.detail : "", "ERR_NAME_NOT_RESOLVED");

  const silent: ProbeFetch = (_url, init) =>
    new Promise((_resolve, reject) =>
      init.signal.addEventListener("abort", () => reject(new Error("aborted"))),
    );
  const timedOut = await probeServer("https://slow.example", silent, 10);
  assert.match(!timedOut.ok ? timedOut.error : "", /did not answer/);

  const lictory: ProbeFetch = async (url) => ({
    status: 200,
    url,
    contentType: "application/json",
    text: JSON.stringify(lictoryBody),
  });
  assert.equal(
    (await probeServer("https://lictory.example.com", lictory)).ok,
    true,
  );
});

// A network of servers, each answering some paths with JSON.
const network =
  (servers: Record<string, unknown>): ProbeFetch =>
  (url) => {
    const { origin } = new URL(url);
    if (!(origin in servers) && !(url in servers))
      return Promise.reject(new Error("net::ERR_NAME_NOT_RESOLVED"));
    const body = servers[url];
    return Promise.resolve({
      status: body ? 200 : 404,
      url,
      contentType: "application/json",
      text: JSON.stringify(body ?? { error: "Not found" }),
    });
  };
const shiftHub = (at: string, own = at) => ({
  [at]: true,
  [`${at}/api/v1/instance`]: {
    product: "shift",
    name: "Lictory Shift",
    version: "0.1.0",
    origin: own,
    needsSetup: false,
    signIn: { password: true, oidc: [] },
    later: "a field this app does not know",
  },
});

void test("a server that is not Lictory is asked whether it is Shift", async () => {
  assert.deepEqual(
    await probeServer(
      "https://shift.example.com",
      network(shiftHub("https://shift.example.com")),
    ),
    {
      ok: true,
      origin: "https://shift.example.com",
      insecure: false,
      product: "shift",
      moved: false,
    },
  );
  const neither = await probeServer(
    "https://wiki.example.com",
    network({ "https://wiki.example.com": true }),
  );
  assert.match(
    !neither.ok ? neither.error : "",
    /neither like Lictory nor like Shift/,
  );
});

void test("a hub is added at the address it calls its own, once that answers", async () => {
  const own = "https://shift.example.com";
  const inside = "http://10.0.0.5:4800";
  assert.deepEqual(
    await probeServer(
      inside,
      network({ ...shiftHub(inside, own), ...shiftHub(own) }),
    ),
    { ok: true, origin: own, insecure: false, product: "shift", moved: true },
  );

  const refused = async (at: string, servers: Record<string, unknown>) => {
    const asked: string[] = [];
    const fetch = network(servers);
    const result = await probeServer(at, (url, init) => {
      asked.push(url);
      return fetch(url, init);
    });
    return { error: result.ok ? "" : result.error, asked };
  };
  // Never from HTTPS down to HTTP, and that address is not even asked.
  const downgrade = await refused(own, {
    ...shiftHub(own, "http://shift.example.com"),
    ...shiftHub("http://shift.example.com"),
  });
  assert.match(downgrade.error, /not encrypted/);
  assert.equal(downgrade.asked.length, 2);
  // Nor from another computer to this one.
  const loopback = await refused(inside, {
    ...shiftHub(inside, "http://localhost:4800"),
    ...shiftHub("http://localhost:4800"),
  });
  assert.match(loopback.error, /only on the server itself/);
  assert.equal(loopback.asked.length, 2);
  // Plain HTTP to another computer is typed, never offered.
  const local = "http://localhost:4800";
  assert.match(
    (await refused(local, { ...shiftHub(local, inside), ...shiftHub(inside) }))
      .error,
    /not encrypted\. Enter that address/,
  );
  // Shift sends a bare origin.
  assert.match(
    (await refused(own, shiftHub(own, `${own}/subpath`))).error,
    /neither like Lictory nor like Shift/,
  );
  // Another site is not Shift because somebody says so, nor is a chain of
  // hubs followed.
  for (const other of [
    { "https://bank.example": true },
    shiftHub("https://bank.example", "https://third.example"),
  ])
    assert.match(
      (
        await refused(own, {
          ...shiftHub(own, "https://bank.example"),
          ...other,
        })
      ).error,
      /no Shift answers there/,
    );
  assert.match(
    (await refused(own, shiftHub(own, "https://gone.example"))).error,
    /says its address is https:\/\/gone\.example\. No server named/,
  );
});

void test("deep links name a server host and an in-app path", () => {
  assert.deepEqual(
    parseDeepLink("lictory://Lictory.Example.com/acme/items/PAY-142?pr=3#c1"),
    { host: "lictory.example.com", path: "/acme/items/PAY-142?pr=3#c1" },
  );
  assert.deepEqual(parseDeepLink("lictory://localhost:3000"), {
    host: "localhost:3000",
    path: "/",
  });
  assert.deepEqual(parseDeepLink("LICTORY://lictory.example.com/"), {
    host: "lictory.example.com",
    path: "/",
  });
  for (const link of [
    "https://lictory.example.com/acme",
    "lictory://",
    "lictory://user:pw@lictory.example.com/x",
    "lictory:///acme",
    "lictory://lictory.example.com//evil.example/x",
    `lictory://h/${"a".repeat(9000)}`,
  ])
    assert.equal(parseDeepLink(link), null, link);
});

void test("the deep link is found among a second instance's arguments", () => {
  assert.equal(
    deepLinkFromArgv([
      "C:\\Program Files\\Lictory\\Lictory.exe",
      "--allow-file-access-from-files",
      "lictory://lictory.example.com/acme",
    ]),
    "lictory://lictory.example.com/acme",
  );
  assert.equal(deepLinkFromArgv(["/usr/bin/lictory", "--hidden"]), null);
});

void test("a link opens on the configured server with that host", () => {
  const servers = [
    { id: "a", origin: "http://lictory.example.com" },
    { id: "b", origin: "https://lictory.example.com" },
    { id: "c", origin: "https://other.example.com:8443" },
  ];
  assert.equal(
    serverForLink({ host: "lictory.example.com", path: "/" }, servers)?.id,
    "b",
  );
  assert.equal(
    serverForLink({ host: "other.example.com:8443", path: "/" }, servers)?.id,
    "c",
  );
  assert.equal(
    serverForLink({ host: "other.example.com", path: "/" }, servers),
    undefined,
  );
  assert.equal(
    originForHost("lictory.example.com"),
    "https://lictory.example.com",
  );
  assert.equal(originForHost("localhost:3000"), "http://localhost:3000");
});

void test("servers are added once, selected, moved and removed", () => {
  const a = addServer(emptyServers, {
    id: "aaaaaaaa-1",
    origin: "https://a.example.com",
    product: "lictory",
    now,
  });
  assert.equal(a.added, true);
  assert.equal(a.state.activeId, "aaaaaaaa-1");
  assert.equal(a.server.name, "a.example.com");
  const b = addServer(a.state, {
    id: "bbbbbbbb-2",
    origin: "https://b.example.com",
    product: "lictory",
    name: "Acme",
    now,
  });
  assert.equal(b.state.activeId, "bbbbbbbb-2");
  const again = addServer(b.state, {
    id: "cccccccc-3",
    origin: "https://a.example.com",
    product: "lictory",
    now,
  });
  assert.equal(again.added, false);
  assert.equal(again.state.servers.length, 2);
  assert.equal(again.state.activeId, "aaaaaaaa-1");

  const moved = moveServer(b.state, "bbbbbbbb-2", -1);
  assert.deepEqual(
    moved.servers.map((s) => s.id),
    ["bbbbbbbb-2", "aaaaaaaa-1"],
  );
  assert.equal(serverForShortcut(moved, 1)?.id, "bbbbbbbb-2");
  assert.equal(serverForShortcut(moved, 3), undefined);

  const removed = removeServer(b.state, "bbbbbbbb-2");
  assert.equal(removed.activeId, "aaaaaaaa-1");
  assert.equal(removeServer(removed, "aaaaaaaa-1").activeId, null);
  assert.equal(partitionFor({ id: "aaaaaaaa-1" }), "persist:server-aaaaaaaa-1");
});

void test("a damaged servers file keeps its valid entries", () => {
  const state = normalizeServers({
    activeId: "missing",
    servers: [
      { id: "aaaaaaaa-1", origin: "https://a.example.com/path", name: " A " },
      { id: "aaaaaaaa-1", origin: "https://dup.example.com" },
      { id: "bbbbbbbb-2", origin: "https://a.example.com" },
      { id: "short", origin: "https://c.example.com" },
      { id: "dddddddd-4", origin: "javascript:alert(1)" },
      {
        id: "eeeeeeee-5",
        origin: "https://e.example.com",
        lastPath: "//evil.example",
        zoomLevel: 99,
      },
      "garbage",
    ],
  });
  assert.deepEqual(
    state.servers.map((s) => [s.id, s.origin, s.name]),
    [
      ["aaaaaaaa-1", "https://a.example.com", "A"],
      ["eeeeeeee-5", "https://e.example.com", "e.example.com"],
    ],
  );
  assert.equal(state.activeId, "aaaaaaaa-1");
  assert.equal(state.servers[1]?.lastPath, null);
  assert.equal(state.servers[1]?.zoomLevel, 5);
  assert.deepEqual(normalizeServers(null), emptyServers);
});

void test("a servers file written by an administrator before the first launch", () => {
  // The managed-computer recipe of the docs (basics/desktop): only ids and
  // origins; everything else takes its default.
  const state = normalizeServers({
    servers: [{ id: "managed-lictory", origin: "https://lictory.example.com" }],
  });
  assert.deepEqual(state, {
    activeId: "managed-lictory",
    servers: [
      {
        id: "managed-lictory",
        origin: "https://lictory.example.com",
        name: "lictory.example.com",
        organization: null,
        addedAt: new Date(0).toISOString(),
        product: "lictory",
        lastPath: null,
        zoomLevel: 0,
      },
    ],
  });
});

void test("the product labels servers and keeps Shift from the runner", () => {
  const stored = (id: string, host: string, product?: unknown) => ({
    id: `${id}-12345678`,
    origin: `https://${host}`,
    name: "Acme",
    ...(product === undefined ? {} : { product }),
  });
  const lictory = normalizeServers({
    servers: [stored("a", "a.example.com"), stored("b", "b.example.com", "x")],
  });
  // Files from before Shift, and values the app does not know.
  assert.deepEqual(
    lictory.servers.map((s) => s.product),
    ["lictory", "lictory"],
  );
  // One product: names stay as they are.
  assert.equal(serverLabel(lictory.servers[0]!, lictory.servers), "Acme");

  const both = normalizeServers({
    servers: [
      stored("a", "a.example.com"),
      stored("s", "shift.example.com", "shift"),
    ],
  });
  assert.deepEqual(
    both.servers.map((s) => serverLabel(s, both.servers)),
    ["Acme (Lictory, a.example.com)", "Acme (Shift, shift.example.com)"],
  );
  assert.deepEqual(
    runnerServers(both).map((s) => s.origin),
    ["https://a.example.com"],
  );
  // The same address answers as another product now.
  const again = addServer(both, {
    id: "cccccccc-3",
    origin: "https://shift.example.com",
    product: "lictory",
    now,
  });
  assert.equal(again.added, false);
  assert.equal(again.state.servers[1]?.product, "lictory");
  assert.equal(again.server.product, "lictory");
});

void test("one-use tokens in a link's fragment are never stored", () => {
  const path = "/setup?next=1#token=secret";
  const state = normalizeServers({
    servers: [
      {
        id: "aaaaaaaa-1",
        origin: "https://a.example.com",
        lastPath: path,
      },
    ],
  });
  assert.equal(state.servers[0]?.lastPath, "/setup?next=1");
  assert.equal(
    updateServer(state, "aaaaaaaa-1", { lastPath: "/invite#token=secret" })
      .servers[0]?.lastPath,
    "/invite",
  );
});

void test("stored paths and names are validated on update", () => {
  const { state } = addServer(emptyServers, {
    id: "aaaaaaaa-1",
    origin: "https://a.example.com",
    product: "lictory",
    now,
  });
  const updated = updateServer(state, "aaaaaaaa-1", {
    lastPath: "/acme/inbox",
    name: "  ",
  });
  assert.equal(updated.servers[0]?.lastPath, "/acme/inbox");
  assert.equal(updated.servers[0]?.name, "a.example.com");
  assert.equal(
    updateServer(updated, "aaaaaaaa-1", { lastPath: "https://x" }).servers[0]
      ?.lastPath,
    null,
  );
});

void test("a server is named after its organization unless the person named it", () => {
  const { state } = addServer(emptyServers, {
    id: "aaaaaaaa-1",
    origin: "http://localhost:6201",
    product: "lictory",
    now,
  });
  const named = nameFromOrganization(
    state,
    "aaaaaaaa-1",
    " Harborline\nFreight ",
  );
  assert.equal(named.servers[0]?.name, "Harborline Freight");
  assert.equal(initials(named.servers[0].name), "HF");
  // Unchanged: the same state, so nothing is written.
  assert.equal(
    nameFromOrganization(named, "aaaaaaaa-1", "Harborline Freight"),
    named,
  );
  // The organization renames itself; the server follows.
  const renamed = nameFromOrganization(named, "aaaaaaaa-1", "Harborline");
  assert.equal(renamed.servers[0]?.name, "Harborline");
  // No single organization any more: back to the host.
  const none = nameFromOrganization(renamed, "aaaaaaaa-1", null);
  assert.equal(none.servers[0]?.name, "localhost:6201");
  assert.equal(none.servers[0]?.organization, null);
  // A name the person chose stays.
  const chosen = updateServer(renamed, "aaaaaaaa-1", { name: "Work" });
  assert.equal(
    nameFromOrganization(chosen, "aaaaaaaa-1", "Acme").servers[0]?.name,
    "Work",
  );
  // It survives a restart.
  assert.equal(
    normalizeServers(JSON.parse(JSON.stringify(named))).servers[0]
      ?.organization,
    "Harborline Freight",
  );
});

void test("switcher initials", () => {
  assert.equal(initials("Acme Payments"), "AP");
  assert.equal(initials("lictory.example.com"), "LE");
  assert.equal(initials("acme.com"), "AC");
  // Addresses without a name to abbreviate get the server glyph instead.
  assert.equal(initials("localhost:3000"), "");
  assert.equal(initials("127.0.0.1:5001"), "");
  assert.equal(initials("[::1]:3000"), "");
});
