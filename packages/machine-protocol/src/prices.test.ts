import assert from "node:assert/strict";
import { test } from "node:test";
import { listPrice, priceOf, rank } from "./prices";

const day = (text: string) => new Date(`${text}T12:00:00Z`);

void test("a pinned version costs what its model costs, another provider's or an unknown one is unknown", () => {
  const haiku = listPrice("anthropic", "claude-haiku-4-5-20251001");
  assert.deepEqual(haiku, {
    input: 1_000_000,
    cachedInput: 100_000,
    output: 5_000_000,
  });
  assert.equal(listPrice("bedrock", "claude-haiku-4-5"), undefined);
  assert.equal(listPrice("anthropic", "claude-next"), undefined);
  assert.equal(listPrice("anthropic", "constructor"), undefined);
});
void test("a long call has the vendor's long price", () => {
  assert.deepEqual(listPrice("openai", "gpt-6.2-sol")!.longContext, {
    above: 272_000,
    input: 4_000_000,
    cachedInput: 200_000,
    output: 15_000_000,
  });
  assert.equal(
    listPrice("anthropic", "claude-opus-5-6")!.longContext,
    undefined,
  );
});
void test("an announced price holds from its day on", () => {
  assert.equal(
    listPrice("google", "gemini-3.8-flash", day("2026-12-31"))!.input,
    750_000,
  );
  assert.equal(
    listPrice("google", "gemini-3.8-flash", day("2027-01-01"))!.input,
    1_500_000,
  );
});
void test("an entered price goes before the list", () => {
  const price = { input: 1, output: 2 };
  const models = [
    { id: "claude-opus-5-6", price },
    { id: "claude-sonnet-5-6" },
  ];
  assert.equal(
    priceOf({ provider: "anthropic", models }, "claude-opus-5-6"),
    price,
  );
  assert.equal(
    priceOf({ provider: "anthropic", models }, "claude-sonnet-5-6")!.input,
    2_000_000,
  );
});
void test("knows a model by whatever name a reseller gives it", () => {
  const opus = rank("claude-opus-5-6");
  for (const name of [
    "anthropic/claude-opus-5.6",
    "global.anthropic.claude-opus-5-6-v1:0",
  ])
    assert.equal(rank(name), opus);
  assert.equal(
    rank("us.anthropic.claude-opus-4-5-20251101-v1:0"),
    rank("claude-opus-4-5"),
  );
  assert.equal(rank("text-embedding-3-large"), null);
});
