import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lineRange,
  MAX_LINES,
  sendBackInput,
  sendBackRefusal,
  sentBackLine,
  type LineComment,
} from "@lictory/platform/components/code/send-back";
import { numberPatch } from "@lictory/platform/lib/patch";

const file = { path: "src/refunds.ts", previousPath: "src/refund.ts" };
const patch = "@@ -4,2 +4,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;";

void test("a line is quoted with its number on its own side", () => {
  assert.deepEqual(
    numberPatch(patch).map((line) => sentBackLine(line, file)),
    [
      null,
      { path: file.path, line: 4, side: "new", quote: "const a = 1;" },
      { path: file.previousPath, line: 5, side: "old", quote: "const b = 2;" },
      { path: file.path, line: 5, side: "new", quote: "const b = 3;" },
    ],
  );
});

const comment = (id: string, count: number): LineComment => ({
  id,
  path: file.path,
  text: `Fix ${id}`,
  lines: Array.from({ length: count }, (_, i) => ({
    path: file.path,
    line: 10 + i,
    side: "new",
    quote: `line ${i}`,
  })),
});

void test("one comment is sent as it was written, several say where each belongs", () => {
  assert.equal(
    sendBackInput({ note: "", comments: [comment("a", 1)] }).text,
    "Fix a",
  );
  assert.equal(
    sendBackInput({
      note: "Close, but:",
      comments: [comment("a", 1), comment("b", 3)],
    }).text,
    "Close, but:\n- src/refunds.ts, line 10: Fix a\n- src/refunds.ts, lines 10–12: Fix b",
  );
  assert.equal(lineRange(comment("a", 3).lines), "lines 10–12");
});

void test("every comment keeps a quoted line within what one message holds", () => {
  const { lines } = sendBackInput({
    note: "",
    comments: [comment("a", 30), comment("b", 30), comment("c", 1)],
  });
  assert.equal(lines.length, MAX_LINES);
  assert.equal(lines.filter((l) => l.line === 10).length, 3);
});

void test("sending back is refused in words where the agent would not take it", () => {
  const refusal = (
    statuses: ("completed" | "running" | "failed")[],
    { mine = false, canStart = true } = {},
  ) =>
    sendBackRefusal({
      sessions: statuses.map((status) => ({ status })),
      agentName: "Forge",
      mine: () => mine,
      decider: () => "Grace Hopper",
      canStart,
    });
  assert.equal(refusal(["completed"]), null);
  assert.match(refusal(["completed"], { canStart: false })!, /its owner/);
  assert.match(refusal(["completed", "running"])!, /listens to Grace Hopper/);
  assert.equal(refusal(["running"], { mine: true }), null);
  // A continuation that failed carries nothing on: the work before it does.
  assert.equal(refusal(["completed", "failed"]), null);
  assert.match(refusal(["failed"])!, /Retry it first/);
  assert.equal(refusal([]), null);
});
