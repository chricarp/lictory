import assert from "node:assert/strict";
import { test } from "node:test";
import { conversationsOf } from "@lictory/platform/components/factory/conversation";

const part = (
  id: string,
  minute: number,
  over: { parentSessionId?: string; readOnly?: boolean } = {},
) => ({
  id,
  createdAt: `2026-01-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
  parentSessionId: null,
  readOnly: false,
  ...over,
});

const shape = (parts: ReturnType<typeof part>[]) =>
  conversationsOf(parts).map((c) => ({
    id: c.id,
    sessions: c.sessions.map((s) => s.id),
    reviews: c.reviews.map((s) => s.id),
  }));

void test("continuations and reviews belong to the run they are about", () => {
  assert.deepEqual(
    shape([
      part("second", 30),
      part("again", 20, { parentSessionId: "first" }),
      part("review", 10, { readOnly: true }),
      part("retried", 25, { parentSessionId: "first" }),
      part("first", 1),
      part("review 2", 35, { readOnly: true }),
    ]),
    [
      { id: "second", sessions: ["second"], reviews: ["review 2"] },
      {
        id: "first",
        sessions: ["first", "again", "retried"],
        reviews: ["review"],
      },
    ],
  );
});

void test("a review of someone else's change stands alone", () => {
  assert.deepEqual(shape([part("review", 1, { readOnly: true })]), [
    { id: "review", sessions: ["review"], reviews: [] },
  ]);
});

void test("a continuation whose first session is not visible still shows", () => {
  assert.deepEqual(shape([part("b", 2, { parentSessionId: "gone" })]), [
    { id: "b", sessions: ["b"], reviews: [] },
  ]);
});
