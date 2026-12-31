import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelPrice, ModelWire } from "@lictory/machine-protocol/profiles";
import { costOf, Meter, planCost } from "@lictory/core/gateway/meter";
import { events } from "@lictory/core/gateway/provider.test-helper";
import {
  hostProblem,
  redactStream,
  secretProblem,
} from "@lictory/core/gateway/providers";
import { readRequest } from "@lictory/core/gateway/request";
import { RequestProblem } from "@lictory/core/gateway/scan";
import {
  addressProblem,
  networkOf,
  urlProblem,
} from "@lictory/core/gateway/upstream";

// What the gateway decides without a database: which requests go on, what a
// call used and costs, and which addresses may be asked.

// Three dollars a million in, 30 cents cached, 15 out.
const price = { input: 3_000_000, cachedInput: 300_000, output: 15_000_000 };
const wires = [
  "anthropic-messages",
  "openai-responses",
  "openai-chat",
] as const;
const connection = (own: ModelPrice) => ({
  provider: "self-hosted" as const,
  models: [{ id: "big", price: own }],
});

const read = (
  body: object | string,
  wire: ModelWire = "openai-chat",
  ask = true,
  hostsLimited = false,
) =>
  readRequest(
    Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
    wire,
    ["big", "é"],
    ask,
    hostsLimited,
  );
const metered = (
  wire: ModelWire,
  all: unknown[],
  size = Infinity,
  requestBytes = 400,
) => {
  const meter = new Meter(wire, true, requestBytes);
  const text = Buffer.from(
    all
      .map(
        (e) =>
          `event: x\r\ndata: ${typeof e === "string" ? e : JSON.stringify(e)}\r\n\r\n`,
      )
      .join(""),
  );
  for (let i = 0; i < text.length; i += size)
    meter.push(text.subarray(i, i + Math.min(size, text.length)));
  return meter.read();
};

// ------------------------------------------------------------- the request

void test("a request goes on byte for byte, apart from the question for usage", () => {
  const odd =
    ' {"messages":[{"content":"a \\"model\\": \\\\"}], "model" : "big" , "x":[{"y":"}"}],"stream":true } ';
  assert.equal(read(odd, "anthropic-messages").body.toString(), odd);
  const asked = read(odd);
  assert.equal(asked.usageAsked, true);
  assert.deepEqual(JSON.parse(asked.body.toString()), {
    ...(JSON.parse(odd) as object),
    stream_options: { include_usage: true },
  });
  const kept = read({
    model: "big",
    stream: true,
    stream_options: { include_obfuscation: false },
  });
  assert.deepEqual(
    (JSON.parse(kept.body.toString()) as { stream_options: unknown })
      .stream_options,
    { include_obfuscation: false, include_usage: true },
  );
  assert.equal(read({ model: "é" }).model, "é");
});

void test("a request says whether it asks for a tier of another price", () => {
  assert.equal(read({ model: "big" }).premium, false);
  assert.equal(read({ model: "big", service_tier: "flex" }).premium, false);
  assert.equal(read({ model: "big", service_tier: "priority" }).premium, true);
  assert.equal(read({ model: "big", speed: "fast" }).premium, true);
});

void test("work on a plan costs what the vendor's API charges, by any name of the model", () => {
  const used = { input: 1_000_000, cached: 900_000, written: 0, output: 1000 };
  const cost = planCost(used, "claude-sonnet-4-6");
  // 100,000 at $3, 900,000 cached at $0.30 and 1,000 out at $15 a million.
  assert.equal(cost?.costMicroUsd, 300_000 + 270_000 + 15_000);
  assert.deepEqual(planCost(used, "anthropic/claude-sonnet-4.6"), cost);
  // Many calls together are longer than any one of them.
  assert.equal(
    planCost({ ...used, input: 2_000_000 }, "gpt-5.4")?.costMicroUsd,
    2_750_000 + 225_000 + 15_000,
  );
  assert.equal(planCost(used, "model-of-tomorrow"), null);
  assert.equal(planCost(used, null), null);
});

void test("a request that two parsers could read differently is refused", () => {
  for (const body of [
    '{"model":"big"}{"model":"other"}',
    '{"model":"big"},',
    '{"model":"big",}',
    '{"model":"big" "a":1}',
    '{"model":"big","a":"',
    '{"model":"big","a":[}',
    '"big"',
    "null",
  ])
    assert.throws(() => read(body), RequestProblem, body);
  assert.throws(
    () => read({ model: "big", background: true }, "openai-responses"),
    RequestProblem,
  );
  assert.throws(
    () =>
      read({ model: "big", stream: true, stream_options: "x".repeat(4096) }),
    RequestProblem,
  );
});

void test("nobody keeps a request", () => {
  const forwarded = (body: object, wire: ModelWire) =>
    JSON.parse(read({ model: "big", ...body }, wire).body.toString()) as Record<
      string,
      unknown
    >;
  assert.equal(forwarded({}, "openai-responses").store, false);
  assert.deepEqual(
    forwarded({ stream: true, store: true, n: 1 }, "openai-chat"),
    {
      model: "big",
      stream: true,
      store: false,
      n: 1,
      stream_options: { include_usage: true },
    },
  );
  assert.ok(!("store" in forwarded({}, "openai-chat")));
});

// --------------------------------------------------------------- the hosts

const image = "data:image/png;base64,iVBORw0KGgo=";
const inside = "http://10.0.0.5:8080/admin";
/** What agents send, with things in it that only look like something to fetch. */
const usual: Record<ModelWire, object> = {
  "anthropic-messages": {
    model: "big",
    max_tokens: 10,
    system: [
      {
        type: "text",
        text: `See ${inside}`,
        cache_control: { type: "ephemeral" },
      },
    ],
    tools: [
      {
        name: "Open",
        input_schema: { properties: { url: { type: "string" }, tools: {} } },
      },
      { type: "bash_20250124", name: "bash" },
    ],
    messages: [
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            name: "Open",
            input: { source: { url: inside }, image: inside },
          },
          {
            type: "web_search_tool_result",
            content: [{ url: "https://example.com/" }],
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: "iVBOR" },
          },
          {
            type: "search_result",
            source: "https://example.com/",
            content: [],
          },
        ],
      },
    ],
  },
  "openai-responses": {
    model: "big",
    instructions: inside,
    store: false,
    tools: [
      {
        type: "function",
        name: "open",
        parameters: { image_url: { default: inside } },
      },
      {
        type: "namespace",
        name: "docs",
        tools: [{ type: "function", name: "read" }],
      },
    ],
    input: [
      {
        role: "user",
        content: [{ type: "input_image", image_url: image, file_url: null }],
      },
      {
        type: "function_call",
        name: "open",
        arguments: JSON.stringify({ image_url: inside }),
      },
    ],
  },
  "openai-chat": {
    model: "big",
    tools: [
      { type: "function", function: { name: "open", parameters: { url: {} } } },
    ],
    messages: [
      {
        role: "user",
        content: [{ type: "image_url", image_url: { url: image } }],
      },
      {
        role: "user",
        content: [{ type: "file", file: { file_data: "JVBERi0=" } }],
      },
      { role: "assistant", content: inside },
    ],
  },
};

void test("what agents usually send passes, also where hosts are limited", () => {
  for (const wire of wires)
    for (const limited of [false, true])
      assert.equal(
        read(usual[wire], wire, false, limited).body.toString(),
        JSON.stringify(usual[wire]),
      );
});

const user = (part: unknown) => [{ role: "user", content: [part] }];
const source = (url: string) => ({
  type: "image",
  source: { type: "url", url },
});

void test("a provider never fetches an address for an agent", () => {
  const all: [ModelWire, object | string][] = [
    ["anthropic-messages", { messages: user(source(inside)) }],
    [
      "anthropic-messages",
      { messages: user(source("https://example.com/a.png")) },
    ],
    [
      "anthropic-messages",
      {
        messages: user({
          type: "tool_result",
          content: [{ ...source(inside), type: "document" }],
        }),
      },
    ],
    // The second of two is what our own parser would see.
    [
      "anthropic-messages",
      `{"model":"big","messages":[{"content":[{"source":{"url":"${inside}","url":"${image}"}}]}]}`,
    ],
    [
      "openai-responses",
      { input: user({ type: "input_image", image_url: inside }) },
    ],
    [
      "openai-responses",
      { input: user({ type: "input_file", file_url: inside }) },
    ],
    [
      "openai-responses",
      {
        input: [{ output: { type: "computer_screenshot", image_url: inside } }],
      },
    ],
    [
      "openai-chat",
      { messages: user({ type: "image_url", image_url: { url: inside } }) },
    ],
    [
      "openai-chat",
      { messages: user({ type: "image_url", image_url: inside }) },
    ],
    [
      "openai-chat",
      {
        messages: user({ type: "image_url", image_url: "file:///etc/passwd" }),
      },
    ],
    [
      "openai-chat",
      { messages: user({ type: "video_url", video_url: { url: inside } }) },
    ],
    [
      "openai-chat",
      { messages: user({ type: "audio_url", audio_url: { url: inside } }) },
    ],
    [
      "openai-chat",
      { messages: user({ type: "file", file: { file_data: inside } }) },
    ],
    ["openai-chat", { messages: user({ type: "image", image: inside }) }],
    ["openai-chat", { messages: user({ type: "video", video: [inside] }) }],
    ["openai-chat", { messages: user({ type: "image", url: inside }) }],
    [
      "openai-chat",
      { messages: user({ type: "image_url", IMAGE_URL: { Url: inside } }) },
    ],
    [
      "openai-chat",
      `{"model":"big","messages":[{"content":[{"im\\u0061ge_url":{"url":"\\u0068ttp:\\/\\/10.0.0.5"}}]}]}`,
    ],
  ];
  for (const [wire, body] of all) {
    const whole = typeof body === "string" ? body : { model: "big", ...body };
    for (const limited of [false, true])
      assert.throws(
        () => read(whole, wire, false, limited),
        { kind: "address" },
        JSON.stringify(body),
      );
  }
});

void test("where hosts are limited a provider runs nothing that reaches others", () => {
  const all: [ModelWire, object, "tool" | "field"][] = [
    [
      "anthropic-messages",
      { tools: [{ type: "web_fetch_20250910", name: "web_fetch" }] },
      "tool",
    ],
    [
      "anthropic-messages",
      { tools: [{ type: "web_search_20250305" }] },
      "tool",
    ],
    [
      "anthropic-messages",
      { tools: [{ type: "code_execution_20250825" }] },
      "tool",
    ],
    [
      "anthropic-messages",
      { tools: [{ type: "mcp_toolset", mcp_server_name: "x" }] },
      "tool",
    ],
    [
      "anthropic-messages",
      { mcp_servers: [{ type: "url", url: "https://example.com" }] },
      "field",
    ],
    ["anthropic-messages", { container: { skills: [] } }, "field"],
    [
      "openai-responses",
      { tools: [{ type: "mcp", server_url: "https://example.com" }] },
      "tool",
    ],
    ["openai-responses", { tools: [{ type: "web_search" }] }, "tool"],
    ["openai-responses", { tools: [{ type: "code_interpreter" }] }, "tool"],
    [
      "openai-responses",
      { tools: [{ type: "namespace", tools: [{ type: "mcp" }] }] },
      "tool",
    ],
    [
      "openai-responses",
      { input: [{ tools: [{ type: "web_search" }] }] },
      "tool",
    ],
    [
      "openai-responses",
      { tools: [{ server_url: "https://example.com" }] },
      "tool",
    ],
    ["openai-responses", { prompt: { id: "pmpt_1" } }, "field"],
    ["openai-chat", { web_search_options: {} }, "field"],
    ["openai-chat", { plugins: [{ id: "web" }] }, "field"],
    ["openai-chat", { tools: [{ type: "openrouter:web_search" }] }, "tool"],
  ];
  for (const [wire, body, kind] of all) {
    const whole = { model: "big", ...body };
    assert.throws(
      () => read(whole, wire, false, true),
      { kind },
      JSON.stringify(body),
    );
    // Where the session may reach the internet itself, this gives it nothing.
    assert.equal(read(whole, wire, false).model, "big");
  }
});

void test("a request nested without end is read in one pass", () => {
  const deep = `{"model":"big","messages":${"[".repeat(2_000_000)}${"]".repeat(2_000_000)}}`;
  const began = performance.now();
  read(deep, "anthropic-messages", false, true);
  assert.ok(performance.now() - began < 5_000);
});

// --------------------------------------------------------------- the meter

const sums = ({ parts }: ReturnType<Meter["read"]>) =>
  parts.map(({ input, cached, output }) => ({ input, cached, output }));

void test("usage is read however the bytes are cut", () => {
  for (const wire of wires)
    for (const size of [1, 7, 64, Infinity]) {
      const used = metered(wire, events[wire]("ü".repeat(20)), size);
      assert.equal(used.complete, true);
      assert.deepEqual(sums(used), [{ input: 1200, cached: 1000, output: 40 }]);
    }
});

void test("of a broken stream what is known is kept and the rest is estimated", () => {
  const broken = metered(
    "anthropic-messages",
    events["anthropic-messages"]("a".repeat(800)).slice(0, 3),
  );
  assert.equal(broken.complete, false);
  assert.deepEqual(sums(broken), [{ input: 1200, cached: 1000, output: 200 }]);
  const blind = metered(
    "openai-chat",
    events["openai-chat"]("a".repeat(80)).slice(0, 1),
  );
  assert.equal(blind.complete, false);
  assert.deepEqual(sums(blind), [{ input: 100, cached: 0, output: 20 }]);
  const iterations = [
    { type: "compaction", input_tokens: 1000, output_tokens: 100 },
    { type: "message", input_tokens: 10, output_tokens: 1 },
  ];
  assert.deepEqual(
    metered("anthropic-messages", [
      { type: "message_start", message: { usage: { iterations } } },
    ]).parts.map((p) => p.input),
    [1000, 10],
  );
});

void test("a compaction, an advisor and hidden thinking are counted", () => {
  const usage = {
    input_tokens: 10,
    output_tokens: 5,
    iterations: [
      { type: "compaction", input_tokens: 1000, output_tokens: 100 },
      { type: "message", input_tokens: 10, output_tokens: 5 },
      {
        type: "advisor_message",
        model: "unpriced",
        input_tokens: 7,
        output_tokens: 7,
      },
    ],
  };
  const all = metered("anthropic-messages", [{ type: "message_delta", usage }]);
  assert.deepEqual(
    all.parts.map((p) => p.input + p.output),
    [1100, 15, 14],
  );
  assert.equal(costOf(all, "big", connection(price)), null);
  // Gemini counts its thinking in the total only.
  const gemini = metered("openai-chat", [
    {
      choices: [{ finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 65 },
    },
  ]);
  assert.equal(gemini.parts[0]!.output, 55);
});

void test("each kind of token has its own price, rounded once per call", () => {
  const cost = (part: object, own: object = {}, premium = false) =>
    costOf(
      {
        parts: [
          {
            model: null,
            input: 0,
            cached: 0,
            written: 0,
            writtenLong: 0,
            output: 0,
            ...part,
          },
        ],
        premium,
      },
      "big",
      connection({ ...price, ...own }),
    )?.costMicroUsd ?? null;
  const input = 1_000_000;
  assert.equal(cost({ input, cached: input }), 300_000);
  assert.equal(cost({ input, written: input }), 3_750_000);
  assert.equal(cost({ input, written: input, writtenLong: input }), 6_000_000);
  assert.equal(cost({ input, written: input }, { cacheWrite: 1 }), 1);
  assert.equal(
    cost({ input, cached: input }, { cachedInput: undefined }),
    3_000_000,
  );
  assert.equal(cost({ output: 1 }), 15);
  const longContext = { above: 200_000, input: 6_000_000, output: 22_500_000 };
  assert.equal(cost({ input: 200_000 }, { longContext }), 600_000);
  assert.equal(cost({ input: 200_001 }, { longContext }), 1_200_006);
  // The rest of the cost is fresh input.
  assert.deepEqual(
    costOf(
      {
        parts: [
          {
            model: null,
            input: 3 * input,
            cached: input,
            written: input,
            writtenLong: 0,
            output: 1000,
          },
        ],
        premium: false,
      },
      "big",
      connection(price),
    ),
    {
      costMicroUsd: 3_000_000 + 300_000 + 3_750_000 + 15_000,
      cacheReadMicroUsd: 300_000,
      cacheWriteMicroUsd: 3_750_000,
      outputMicroUsd: 15_000,
      cacheSavedMicroUsd: 2_700_000,
    },
  );
  // Nobody knows what another tier costs.
  assert.equal(cost({ input: 1 }, {}, true), null);
  const iterations = [33, 56, 11].map((input_tokens) => ({
    type: "message",
    input_tokens,
  }));
  const usage = metered("anthropic-messages", [
    { type: "message_delta", usage: { iterations } },
  ]);
  assert.equal(
    costOf(usage, "big", connection({ input: 10_000, output: 1 }))
      ?.costMicroUsd,
    1,
  );
});

// --------------------------------------------------- addresses and secrets

void test("nobody reaches metadata, link-local or addresses that are no host", () => {
  for (const address of [
    "169.254.169.254",
    "::ffff:169.254.169.254",
    "64:ff9b::a9fe:a9fe",
    "2002:a9fe:a9fe::1",
    "fe80::1",
    "fd00:ec2::254",
    "0.0.0.0",
    "::",
    "100.100.100.200",
    "168.63.129.16",
    "224.0.0.1",
  ])
    assert.ok(addressProblem(address, "private"), address);
  assert.ok(urlProblem("http://metadata.google.internal/", "private"));
  // The same address, written in hexadecimal.
  assert.ok(urlProblem("http://0xa9.0xfe.0xa9.0xfe/", "private"));
});

void test("private addresses need the installation's leave, and are never a person's own", () => {
  const allowed = { MODELS_ALLOW_PRIVATE_NETWORKS: "true" };
  assert.equal(networkOf(false, {}), "public");
  assert.equal(networkOf(false, allowed), "private");
  assert.equal(networkOf(true, allowed), "personal");
  for (const address of [
    "10.0.0.1",
    "127.0.0.1",
    "192.168.1.1",
    "::1",
    "fd12::1",
    "::ffff:10.0.0.1",
    "100.64.0.1",
  ]) {
    assert.equal(addressProblem(address, "private"), null, address);
    assert.match(
      addressProblem(address, "public")!,
      /MODELS_ALLOW_PRIVATE_NETWORKS/,
    );
    assert.match(addressProblem(address, "personal")!, /administrator/);
  }
  assert.equal(addressProblem("93.184.215.14", "personal"), null);
  assert.equal(urlProblem("https://api.example.test/v1", "public"), null);
  assert.ok(urlProblem("file:///etc/passwd", "private"));
  assert.ok(urlProblem("https://user:key@api.example.test/", "private"));
});

void test("a provider's key travels encrypted, and a Google key only to Google", () => {
  assert.match(hostProblem("azure", "http://models.example.test")!, /https/);
  assert.equal(hostProblem("azure", "https://models.example.test"), null);
  assert.ok(hostProblem("vertex", "https://googleapis.com.example.test/v1"));
  assert.equal(
    hostProblem("vertex", "https://aiplatform.googleapis.com/v1"),
    null,
  );
  assert.ok(hostProblem("self-hosted", null));
  assert.ok(secretProblem("anthropic", "sk-two words"));
  assert.ok(secretProblem("vertex", "{}"));
  assert.equal(secretProblem("anthropic", "sk-ant-1"), null);
});

void test("a key is hidden however it is cut across chunks", () => {
  const secret = "sk-the-key-0123";
  const text = `a${secret}b sk-the-k ${secret}${secret} sk-the-key-012`;
  for (const size of [1, 2, 5, 14, 15, 16, 100]) {
    const redact = redactStream(secret);
    let out = "";
    for (let i = 0; i < text.length; i += size)
      out += redact(Buffer.from(text.slice(i, i + size))).toString();
    assert.equal(
      out + redact().toString(),
      "a***b sk-the-k ****** sk-the-key-012",
      String(size),
    );
  }
});
