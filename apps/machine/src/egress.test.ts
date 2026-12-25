import dns from "node:dns/promises";
import { once } from "node:events";
import {
  createServer,
  request,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  type connect,
  createServer as listen,
  type AddressInfo,
} from "node:net";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import {
  contains,
  finishing,
  stubEnv,
} from "@lictory/machine/test/check.test-helper";
import {
  Egress,
  SERVER_ALIAS,
  type EgressRules,
} from "@lictory/machine/egress";

finishing();

const lookups: string[] = [];
/** Holds every answer back. */
let waitFor: Promise<void> | null = null;
const names: Record<string, string[]> = {
  "internal.example.test": ["10.1.2.3"],
  "metadata.example.test": ["169.254.169.254"],
  "mapped.example.test": ["::ffff:127.0.0.1"],
  "a.wild.example.test": ["10.1.2.3"],
};
mock.method(dns, "lookup", async (name: string) => {
  lookups.push(name);
  await waitFor;
  if (!names[name]) throw new Error(`No such host: ${name}`);
  return names[name].map((address) => ({
    address,
    family: address.includes(":") ? 6 : 4,
  }));
});

const closing: (() => void)[] = [];
afterEach(() => {
  lookups.length = 0;
  waitFor = null;
  for (const close of closing.splice(0)) close();
});
const at = (server: { address(): unknown }) =>
  (server.address() as AddressInfo).port;

async function open(rules: Partial<EgressRules> = {}) {
  const refused: string[] = [];
  const egress = new Egress(
    {
      mode: "public",
      allow: [],
      project: null,
      lictory: "https://hub.example.test",
      ...rules,
    },
    (host) => refused.push(host),
  );
  const door = listen({ allowHalfOpen: true }, (socket) =>
    egress.accept(socket),
  ).listen(0, "127.0.0.1");
  await once(door, "listening");
  closing.push(() => (egress.close(), door.close()));
  const via = (options: object) =>
    request({ host: "127.0.0.1", port: at(door), agent: false, ...options });
  return {
    egress,
    refused,
    port: at(door),
    tunnel: async (to: string) => {
      const asked = via({ method: "CONNECT", path: to }).end();
      const [res, socket, head] = (await once(asked, "connect")) as [
        IncomingMessage,
        ReturnType<typeof connect>,
        Buffer,
      ];
      if (head.length) socket.unshift(head);
      closing.push(() => socket.destroy());
      return { status: res.statusCode, socket };
    },
    get: async (
      url: string,
      headers: Record<string, string> = {},
      body?: string,
    ) => {
      const asked = via({
        path: url,
        headers,
        method: body === undefined ? "GET" : "POST",
      }).end(body);
      const [res] = (await once(asked, "response")) as [IncomingMessage];
      let text = "";
      for await (const chunk of res) text += String(chunk);
      return { status: res.statusCode, text, headers: res.headers };
    },
  };
}
/** Something on this machine's loopback that says what it was asked. */
async function lictory() {
  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    res.end(JSON.stringify({ url: req.url, headers: req.headers, body }));
  };
  const server = createServer((req, res) => void answer(req, res)).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  closing.push(() => server.close());
  return `http://127.0.0.1:${at(server)}`;
}

void describe("refusing", () => {
  for (const to of [
    "127.0.0.1:80",
    "[::1]:80",
    "2130706433:80",
    "0x7f.1:80",
    "169.254.169.254:80",
    "10.0.0.1:443",
    "internal.example.test:443",
    "metadata.example.test:80",
    "mapped.example.test:80",
  ] as const)
    void test(`CONNECT ${to}`, async () => {
      const { tunnel, refused } = await open();
      assert.equal((await tunnel(to)).status, 403);
      assert.equal(refused.length, 1);
    });

  void test("a plain request is checked like a tunnel, and a host is reported once", async () => {
    const { get, refused } = await open();
    for (const path of ["a", "b"])
      assert.equal(
        (await get(`http://metadata.example.test/${path}`)).status,
        403,
      );
    assert.deepEqual(refused, ["metadata.example.test:80"]);
  });

  void test("a host outside a list is refused before anyone looks up its name", async () => {
    const byNode = await open({
      mode: "allowlist",
      allow: ["registries", "*.example.org"],
    });
    assert.equal(
      (await byNode.tunnel("secret-in-a-name.example.test:443")).status,
      403,
    );
    const byProject = await open({ project: ["example.org"] });
    assert.equal(
      (await byProject.tunnel("secret-in-a-name.example.test:443")).status,
      403,
    );
    assert.deepEqual(lookups, []);
  });

  void test("a private host needs its whole name on the machine; a wildcard or a project cannot open it", async () => {
    // Nothing listens at 10.1.2.3:1, so all that is let through ends in a failed connection.
    const seen = async (
      rules: Partial<EgressRules>,
      to = "a.wild.example.test:1",
    ) => {
      const { tunnel } = await open(rules);
      return Promise.race([
        tunnel(to).then((t) => t.status),
        new Promise((resolve) => setTimeout(resolve, 400, "let through")),
      ]);
    };
    assert.equal(await seen({ allow: ["*.wild.example.test"] }), 403);
    assert.equal(await seen({ project: ["a.wild.example.test"] }), 403);
    assert.notEqual(await seen({ allow: ["a.wild.example.test"] }), 403);
    assert.equal(await seen({ allow: ["a.wild.example.test:2"] }), 403);
    // Metadata stays closed whatever a list says.
    assert.equal(
      await seen(
        { allow: ["metadata.example.test"] },
        "metadata.example.test:1",
      ),
      403,
    );
    assert.equal(await seen({ mode: "open" }, "metadata.example.test:1"), 403);
  });
});

void describe("Lictory", () => {
  void test("is reachable on loopback under a name of its own, in every mode, and nothing beside it is", async () => {
    const address = await lictory();
    const { get, egress, tunnel } = await open({
      mode: "allowlist",
      project: [],
      lictory: `${address}/gateway`,
    });
    const url = egress.serverUrl(`${address}/gateway`);
    assert.equal(new URL(url).hostname, SERVER_ALIAS);
    const answer = await get(
      `${url}/v1/messages?x=1`,
      { "proxy-authorization": "no", authorization: "key" },
      "ask",
    );
    const asked = JSON.parse(answer.text) as {
      url: string;
      headers: Record<string, string>;
      body: string;
    };
    assert.partialDeepStrictEqual(asked, {
      url: "/gateway/v1/messages?x=1",
      body: "ask",
    });
    assert.partialDeepStrictEqual(asked.headers, {
      host: new URL(address).host,
      authorization: "key",
    });
    assert.equal(asked.headers["proxy-authorization"], undefined);
    assert.equal((await tunnel(`${SERVER_ALIAS}:1`)).status, 403);
    assert.equal((await tunnel("127.0.0.1:1")).status, 403);
  });

  void test("a public lictory keeps its address", async () => {
    const { egress } = await open();
    assert.equal(
      egress.serverUrl("https://hub.example.test/gateway"),
      "https://hub.example.test/gateway",
    );
  });
});

for (const [image, hosts, comes] of [
  ["postgres:17-alpine", ["docker.io"], true],
  ["acme/tools", ["docker.io"], true],
  ["postgres:17-alpine", ["registries"], false],
  ["ghcr.io/acme/tools:1", ["ghcr.io:443"], true],
  ["ghcr.io.evil.test/acme/tools", ["ghcr.io"], false],
  ["registry.acme.test:5000/tools@sha256:0", ["*.acme.test:5000"], true],
  ["registry.acme.test/tools", ["*.acme.test:5000"], false],
] as const)
  void test(`where hosts are named, ${image} with ${JSON.stringify(hosts)} comes: ${comes}`, () => {
    const lictory = "https://hub.example.test";
    const refuses = (rules: object) =>
      new Egress(
        { mode: "public", allow: [], project: null, lictory, ...rules },
        () => undefined,
      ).refusesImage(image);
    assert.equal(refuses({}), null);
    // Private hosts a machine lets through are no list of all that may be reached.
    assert.equal(refuses({ allow: ["10.0.0.7"] }), null);
    assert.equal(refuses({ mode: "allowlist", allow: hosts }) === null, comes);
    assert.equal(refuses({ project: hosts }) === null, comes);
    assert.notEqual(
      refuses({ mode: "allowlist", allow: ["github.com"], project: hosts }),
      null,
    );
  });

void test("a tunnel carries both directions and a half-closed end", async () => {
  const address = await lictory();
  const { tunnel, egress } = await open({ lictory: address });
  const { status, socket } = await tunnel(
    `${new URL(egress.serverUrl(address)).host}`,
  );
  assert.equal(status, 200);
  socket.end("GET /through HTTP/1.0\r\nhost: x\r\n\r\n");
  let said = "";
  for await (const chunk of socket) said += String(chunk);
  contains(said, "/through");
});

void test("closing ends open tunnels", async () => {
  const quiet = listen(() => undefined).listen(0, "127.0.0.1");
  await once(quiet, "listening");
  closing.push(() => quiet.close());
  const { tunnel, egress } = await open({
    lictory: `http://127.0.0.1:${at(quiet)}`,
  });
  const { socket } = await tunnel(`${SERVER_ALIAS}:${at(quiet)}`);
  const closed = once(socket.resume(), "close");
  egress.close();
  await closed;
});

void test("behind this machine's own proxy, the internet goes through it and refusals stay ours", async () => {
  const asked: string[] = [];
  const outer = createServer((req, res) => {
    asked.push(
      `${req.method} ${req.url} ${req.headers["proxy-authorization"]}`,
    );
    res.end("from outside");
  }).on("connect", (req, socket) => {
    asked.push(`CONNECT ${req.url}`);
    socket.end("HTTP/1.1 200 OK\r\n\r\nhello");
  });
  outer.listen(0, "127.0.0.1");
  await once(outer, "listening");
  closing.push(() => outer.close());
  stubEnv("http_proxy", `http://user:pass@127.0.0.1:${at(outer)}`);
  stubEnv("https_proxy", `http://127.0.0.1:${at(outer)}`);
  stubEnv("no_proxy", "");
  const { get, tunnel } = await open();
  assert.equal(
    (await get("http://unknown-here.example.test/x")).text,
    "from outside",
  );
  const { status, socket } = await tunnel("unknown-here.example.test:443");
  assert.equal(status, 200);
  let said = "";
  for await (const chunk of socket) said += String(chunk);
  assert.equal(said, "hello");
  assert.equal((await tunnel("internal.example.test:443")).status, 403);
  assert.deepEqual(asked, [
    `GET http://unknown-here.example.test/x Basic ${Buffer.from("user:pass").toString("base64")}`,
    "CONNECT unknown-here.example.test:443",
  ]);
});

void test("an HTTPS company proxy gets TLS for both requests and tunnels", async () => {
  const starts: number[] = [];
  const outer = listen((socket) => {
    socket.once("data", (chunk) => {
      starts.push((chunk as Buffer)[0]!);
      socket.destroy();
    });
  }).listen(0, "127.0.0.1");
  await once(outer, "listening");
  closing.push(() => outer.close());
  for (const key of ["http_proxy", "https_proxy"])
    stubEnv(key, `https://127.0.0.1:${at(outer)}`);
  stubEnv("no_proxy", "");
  const { get, tunnel } = await open();
  assert.equal((await get("http://unknown-here.example.test/x")).status, 502);
  assert.equal((await tunnel("unknown-here.example.test:443")).status, 502);
  assert.deepEqual(starts, [22, 22]); // TLS handshake records.
});

void test("a lictory on the other side of this machine's proxy is reached through it", async () => {
  const asked: string[] = [];
  const outer = createServer(
    (req, res) => (asked.push(`${req.method} ${req.url}`), res.end("hub")),
  );
  outer.on("connect", (req, socket) => {
    asked.push(`CONNECT ${req.url}`);
    socket.end("HTTP/1.1 200 OK\r\n\r\n");
  });
  outer.listen(0, "127.0.0.1");
  await once(outer, "listening");
  closing.push(() => outer.close());
  for (const key of ["http_proxy", "https_proxy"])
    stubEnv(key, `http://127.0.0.1:${at(outer)}`);
  stubEnv("no_proxy", "127.0.0.1");
  const { tunnel } = await open();
  assert.equal((await tunnel("hub.example.test:443")).status, 200);
  const plain = await open({ lictory: "http://hub.example.test" });
  assert.equal((await plain.get("http://hub.example.test/x")).text, "hub");
  assert.deepEqual(asked, [
    "CONNECT hub.example.test:443",
    "GET http://hub.example.test/x",
  ]);
  // One on this machine's loopback is not behind any proxy.
  const address = await lictory();
  const near = await open({ lictory: address });
  assert.equal(
    (await near.get(`${near.egress.serverUrl(address)}/y`)).status,
    200,
  );
  assert.equal(asked.length, 2);
});

void test("an exception from this machine's proxy counts for its port, and opens no closed address", async () => {
  const asked: string[] = [];
  const outer = createServer(
    (req, res) => (asked.push(req.url!), res.end("outer")),
  );
  outer.listen(0, "127.0.0.1");
  await once(outer, "listening");
  closing.push(() => outer.close());
  stubEnv("http_proxy", `http://127.0.0.1:${at(outer)}`);
  stubEnv(
    "no_proxy",
    "unknown-here.example.test:8080,metadata.example.test:8080",
  );
  const { get } = await open();
  assert.equal((await get("http://unknown-here.example.test/")).text, "outer");
  // Directly, this machine has to know the name itself.
  assert.notEqual(
    (await get("http://unknown-here.example.test:8080/")).text,
    "outer",
  );
  assert.notEqual(
    (await get("http://metadata.example.test:8080/")).status,
    200,
  );
  assert.deepEqual(asked, ["http://unknown-here.example.test/"]);
});

void test("one job keeps few names waiting at a time, and asks for each once", async () => {
  const { tunnel } = await open();
  const gate = Promise.withResolvers<void>();
  waitFor = gate.promise;
  const all = Array.from({ length: 12 }, (_, i) =>
    tunnel(`slow-${i % 6}.example.test:443`),
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(lookups.length, 2);
  gate.resolve();
  for (const { status } of await Promise.all(all)) assert.equal(status, 502);
  assert.deepEqual(
    lookups.toSorted(),
    Array.from({ length: 6 }, (_, i) => `slow-${i}.example.test`),
  );
});
