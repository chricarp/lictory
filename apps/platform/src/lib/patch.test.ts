import assert from "node:assert/strict";
import { test } from "node:test";
import { fileDiff, numberPatch, splitDiff } from "@lictory/platform/lib/patch";

void test("diff lines carry their numbers in the old and the new file", () => {
  const lines = numberPatch(
    [
      "@@ -10,4 +10,5 @@ export function refund(",
      " const amount = charge.amount;",
      "-if (amount > 0) {",
      "+if (amount > 0 && !charge.refunded) {",
      "+  audit(charge);",
      " return issue(amount);",
      "@@ -40 +41 @@",
      "-}",
      "+};",
      "\\ No newline at end of file",
    ].join("\n"),
  );
  assert.deepEqual(
    lines.map((l) => [l.kind, l.old, l.new]),
    [
      ["hunk", undefined, undefined],
      ["context", 10, 10],
      ["delete", 11, undefined],
      ["add", undefined, 11],
      ["add", undefined, 12],
      ["context", 12, 13],
      ["hunk", undefined, undefined],
      ["delete", 40, undefined],
      ["add", undefined, 41],
      ["note", undefined, undefined],
    ],
  );
});

void test("Git's file headers are no lines of the change", () => {
  const header =
    "diff --git a/a.ts b/a.ts\nindex 4b72bbe..5768154 100644\n--- a/a.ts\n+++ b/a.ts\n";
  assert.deepEqual(numberPatch(header + "@@ -1 +1 @@\n-a\n+b\n"), [
    { kind: "hunk", text: "@@ -1 +1 @@" },
    { kind: "delete", text: "-a", old: 1 },
    { kind: "add", text: "+b", new: 1 },
  ]);
  assert.deepEqual(
    numberPatch("diff --git a/a b/b\nrename from a\nrename to b\n").map(
      (l) => l.kind,
    ),
    ["note", "note", "note"],
  );
});

void test("a session's diff splits by file, binary files say so and a cut file is dropped", () => {
  const diff = [
    "diff --git a/src/refunds.ts b/src/refunds.ts",
    "index 1111111..2222222 100644",
    "--- a/src/refunds.ts",
    "+++ b/src/refunds.ts",
    "@@ -1 +1,2 @@",
    "-export const refund = 1;",
    "+export const refund = 2;",
    "+export const retries = 3;",
    "diff --git a/docs/a b.md b/docs/a b.md",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/docs/a b.md",
    "@@ -0,0 +1 @@",
    "+# Refunds",
    "diff --git a/logo.png b/logo.png",
    "new file mode 100644",
    "Binary files /dev/null and b/logo.png differ",
    "diff --git a/old.ts b/new.ts",
    "similarity index 100%",
    "rename from old.ts",
    "rename to new.ts",
    "",
  ].join("\n");
  assert.deepEqual(Object.fromEntries(splitDiff(diff)), {
    "src/refunds.ts": {
      hunks:
        "@@ -1 +1,2 @@\n-export const refund = 1;\n+export const refund = 2;\n+export const retries = 3;",
      binary: false,
    },
    "docs/a b.md": { hunks: "@@ -0,0 +1 @@\n+# Refunds", binary: false },
    "logo.png": { hunks: null, binary: true },
    "new.ts": { hunks: null, binary: false },
  });
  const cut = `${diff}diff --git a/big.ts b/big.ts\n@@ -1 +1 @@\n-a\n… (900 more characters)`;
  assert.equal(splitDiff(cut).has("big.ts"), false);
  assert.equal(splitDiff(cut).size, 4);
});

void test("a changed file shows its diff, says binary, or says the diff left it out", () => {
  const patches = splitDiff(
    [
      "diff --git a/a.ts b/a.ts",
      "@@ -1 +1 @@",
      "-1",
      "+2",
      "diff --git a/logo.png b/logo.png",
      "Binary files a/logo.png and b/logo.png differ",
      "diff --git a/old.ts b/new.ts",
      "similarity index 100%",
      "rename from old.ts",
      "rename to new.ts",
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    fileDiff({ path: "a.ts", additions: 1, deletions: 1 }, patches),
    {
      kind: "diff",
      hunks: "@@ -1 +1 @@\n-1\n+2",
    },
  );
  assert.deepEqual(fileDiff({ path: "logo.png" }, patches), { kind: "binary" });
  assert.equal(
    fileDiff({ path: "new.ts", additions: 0, deletions: 0 }, patches),
    null,
  );
  assert.deepEqual(
    fileDiff({ path: "bun.lock", additions: 900, deletions: 4 }, patches),
    {
      kind: "too large",
    },
  );
  // No diff in the event at all: counted lines still say it was left out.
  assert.deepEqual(
    fileDiff({ path: "bun.lock", additions: 900, deletions: 4 }, null),
    {
      kind: "too large",
    },
  );
  // A harness's own list of edits has neither counts nor a diff.
  assert.equal(fileDiff({ path: "a.ts" }, null), null);
});
