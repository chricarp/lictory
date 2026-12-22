import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CapabilityContext,
  Principal,
} from "@lictory/core/capabilities/core";
import {
  capabilitiesFor,
  listCapabilities,
} from "@lictory/core/capabilities/registry";
import { gunzipSync } from "node:zlib";
import {
  encodeMcpResponse,
  handleMcp,
  inputSchemaOf,
  serializeMcpResponse,
  toolOf,
} from "@lictory/core/mcp/server";

type Schema = {
  description?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
};

// Fields a model (and the generated reference) would have to guess. The
// fields of nested objects count too; a union's description covers the
// shapes of its variants.
function undescribed(schema: Schema, path = ""): string[] {
  const missing: string[] = [];
  for (const [name, field] of Object.entries(schema.properties ?? {})) {
    const variants = field.anyOf ?? field.oneOf ?? [];
    const own =
      field.description ?? variants.find((v) => v.description)?.description;
    if (!own) missing.push(`${path}${name}`);
    for (const nested of [field, field.items])
      if (nested) missing.push(...undescribed(nested, `${path}${name}.`));
  }
  return missing;
}

void test("every field of every MCP tool says what it is", () => {
  const missing = listCapabilities("mcp").flatMap((capability) =>
    undescribed(inputSchemaOf(capability) as Schema).map(
      (field) => `${capability.name}: ${field}`,
    ),
  );
  assert.deepEqual(
    missing,
    [],
    "Describe these fields in the capability's schema (.describe), or in mcp/field-descriptions.ts when the name means the same everywhere.",
  );
});

void test("shared identifiers are described for the tool's own objects", () => {
  const describe = (tool: string, field: string) =>
    (
      inputSchemaOf(
        listCapabilities("mcp").find((c) => c.name === tool)!,
      ) as Schema
    ).properties?.[field]?.description ?? "";
  assert.match(describe("getWorkItem", "workItemId"), /key such as PAY-142/);
  assert.match(describe("mergePagePullRequest", "pullRequestId"), /^Page /);
  assert.match(describe("mergeCodePullRequest", "pullRequestId"), /code/);
  assert.match(describe("mergePullRequest", "pullRequestId"), /Specification/);
  // A capability's own description wins over the shared one.
  assert.match(
    describe("getWorkspace", "projectId"),
    /limited to this project/,
  );
});

void test("idempotentHint holds only for calls that are safe to repeat as sent", () => {
  const tool = (name: string) =>
    toolOf(listCapabilities("mcp").find((c) => c.name === name)!);
  // Queries never change anything.
  assert.equal(tool("getWorkItem").annotations.idempotentHint, true);
  // Retry safety that rests on an optional mutationId is not a promise
  // about the same arguments: a client that omits it creates a duplicate.
  for (const name of ["claimItem", "createWorkItem"]) {
    assert.ok("mutationId" in (tool(name).inputSchema.properties as object));
    assert.equal(tool(name).annotations.idempotentHint, false, name);
  }
  // A command that is safe to repeat as it is keeps the hint.
  assert.equal(tool("reactToChannelMessage").annotations.idempotentHint, true);
});

void test("tool schemas leave out what a standard format or the integer type already says", () => {
  const tools = JSON.stringify(listCapabilities("mcp").map(toolOf));
  // A UUID's format stands for its pattern; ids are still validated.
  assert.ok(tools.includes('"format":"uuid"'));
  assert.ok(!tools.includes("[0-9a-fA-F]{8}"));
  assert.ok(!tools.includes(String(Number.MAX_SAFE_INTEGER)));
  // Patterns that carry meaning stay.
  assert.ok(tools.includes('"pattern"'));
});

void test("tools/list, built once per kind of token, is what this token may call", async () => {
  const agent = {
    id: "agent",
    organizationId: "org",
    name: "Forge",
    handle: "forge",
    access: "write" as const,
    projectIds: null,
    sessionId: null,
  };
  const principals: Principal[] = [
    { userId: "a", surface: "mcp", access: "write" },
    { userId: "b", surface: "mcp", access: "read" },
    { userId: "c", surface: "mcp", access: "write", agent },
    {
      userId: "d",
      surface: "mcp",
      access: "read",
      agent: { ...agent, access: "read" },
    },
    {
      userId: "e",
      surface: "mcp",
      access: "write",
      agent: { ...agent, projectIds: ["p"] },
    },
  ];
  const sizes = new Set<number>();
  for (const principal of principals)
    // Twice: the second answer comes from the cache.
    for (const id of [1, 2]) {
      const ctx = { principal } as CapabilityContext;
      for (const meta of [
        undefined,
        { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
      ]) {
        const response = await handleMcp(ctx, {
          jsonrpc: "2.0",
          id,
          method: "tools/list",
          ...(meta ? { params: { _meta: meta } } : {}),
        });
        assert.ok(response && !Array.isArray(response) && "result" in response);
        const result = response.result as { tools: { name: string }[] };
        assert.deepEqual(
          result.tools.map((t) => t.name),
          capabilitiesFor(principal).map((c) => c.name),
        );
        assert.deepEqual(
          JSON.parse(JSON.stringify(result.tools)),
          JSON.parse(JSON.stringify(capabilitiesFor(principal).map(toolOf))),
        );
        // The spliced text is exactly the serialized response.
        assert.equal(serializeMcpResponse(response), JSON.stringify(response));
        assert.equal(
          serializeMcpResponse([response, response]),
          JSON.stringify([response, response]),
        );
        sizes.add(result.tools.length);
      }
    }
  // The kinds of token really differ.
  assert.ok(sizes.size >= 3);
});

void test("large responses are gzipped when the client accepts it, and decode to the same JSON", async () => {
  const ctx = {
    principal: { userId: "a", surface: "mcp", access: "write" },
  } as CapabilityContext;
  const list = (id: number | string) =>
    handleMcp(ctx, { jsonrpc: "2.0", id, method: "tools/list" });
  const decode = (encoded: ReturnType<typeof encodeMcpResponse>) =>
    JSON.parse(
      encoded.encoding === "gzip"
        ? gunzipSync(encoded.body).toString("utf8")
        : String(encoded.body),
    ) as unknown;
  // The tool list: compressed once, then spliced with each request's id.
  for (const id of [1, 2, 'a "quoted" id', 10 ** 12]) {
    const response = (await list(id))!;
    const encoded = encodeMcpResponse(response, "gzip, deflate, br");
    assert.equal(encoded.encoding, "gzip");
    assert.deepEqual(decode(encoded), JSON.parse(JSON.stringify(response)));
    // Far smaller than the text.
    assert.ok(encoded.body.length * 4 < serializeMcpResponse(response).length);
  }
  // Other large responses (a batch here) are compressed as they are.
  const batch = [(await list(1))!, (await list(2))!].flat();
  const encodedBatch = encodeMcpResponse(batch, "gzip");
  assert.equal(encodedBatch.encoding, "gzip");
  assert.deepEqual(decode(encodedBatch), JSON.parse(JSON.stringify(batch)));
  // Small responses, and clients that do not accept gzip, get plain JSON.
  const pong = (await handleMcp(ctx, {
    jsonrpc: "2.0",
    id: 3,
    method: "ping",
  }))!;
  assert.equal(encodeMcpResponse(pong, "gzip").encoding, null);
  const response = (await list(4))!;
  for (const header of [null, "", "br", "gzip;q=0", "identity", "*;q=0"])
    assert.equal(
      encodeMcpResponse(response, header).encoding,
      null,
      String(header),
    );
  for (const header of ["*", "GZIP", "br;q=1, gzip;q=0.5", "gzip;q=0, *"].slice(
    0,
    3,
  ))
    assert.equal(encodeMcpResponse(response, header).encoding, "gzip", header);
  // An explicit refusal wins over the wildcard.
  assert.equal(encodeMcpResponse(response, "gzip;q=0, *").encoding, null);
});
