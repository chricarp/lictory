import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  emptySelection,
  formatBulkOutcome,
  pruneSelection,
  selectedInOrder,
  toggleSelection,
  uniqueOrder,
} from "@lictory/platform/components/items/bulk-selection";

void describe("bulk selection state", () => {
  const order = ["a", "b", "c", "d", "e"];

  void test("toggles individual items and remembers the anchor", () => {
    const first = toggleSelection(emptySelection, "b", order);
    assert.deepEqual([...first.ids], ["b"]);
    assert.equal(first.anchorId, "b");

    const second = toggleSelection(first, "d", order);
    assert.deepEqual([...second.ids], ["b", "d"]);
    assert.equal(second.anchorId, "d");

    const unchecked = toggleSelection(second, "b", order);
    assert.deepEqual([...unchecked.ids], ["d"]);
    assert.equal(unchecked.anchorId, "b");
  });

  void test("Shift+click selects a contiguous range in filtered order", () => {
    const start = toggleSelection(emptySelection, "b", order);
    const forward = toggleSelection(start, "d", order, { shiftKey: true });
    assert.deepEqual([...forward.ids], ["b", "c", "d"]);
    assert.equal(forward.anchorId, "b");

    // Range selection follows the current order even when reversed or re-sorted.
    const reversed = ["e", "d", "c", "b", "a"];
    const backward = toggleSelection(
      toggleSelection(emptySelection, "b", reversed),
      "d",
      reversed,
      { shiftKey: true },
    );
    assert.deepEqual([...backward.ids].sort(), ["b", "c", "d"]);
  });

  void test("Shift+click on a selected row unchecks the range", () => {
    const range = toggleSelection(
      toggleSelection(emptySelection, "a", order),
      "d",
      order,
      { shiftKey: true },
    );
    assert.deepEqual([...range.ids], ["a", "b", "c", "d"]);

    const unchecked = toggleSelection(range, "c", order, { shiftKey: true });
    assert.deepEqual([...unchecked.ids], ["d"]);
  });

  void test("Shift+click without an anchor falls back to toggling the clicked row", () => {
    const next = toggleSelection(emptySelection, "c", order, {
      shiftKey: true,
    });
    assert.deepEqual([...next.ids], ["c"]);
    assert.equal(next.anchorId, "c");
  });

  void test("prunes hidden items and deduplicates repeated rows in review groups", () => {
    const duplicates = ["a", "b", "a", "c"];
    assert.deepEqual(uniqueOrder(duplicates), ["a", "b", "c"]);

    const selected = toggleSelection(
      toggleSelection(emptySelection, "a", order),
      "d",
      order,
    );
    const pruned = pruneSelection(selected, ["a", "b", "c"]);
    assert.deepEqual([...pruned.ids], ["a"]);
    assert.equal(pruned.anchorId, null);

    const items = [
      { id: "a", n: 1 },
      { id: "b", n: 2 },
      { id: "a", n: 1 },
      { id: "c", n: 3 },
    ];
    assert.deepEqual(
      selectedInOrder(items, new Set(["c", "a"])).map((item) => item.id),
      ["a", "c"],
    );
  });
});

void describe("bulk outcome reporting", () => {
  void test("clears selection on full success", () => {
    const report = formatBulkOutcome(
      { type: "status", label: "In Progress" },
      3,
      [],
    );
    assert.deepEqual(report, {
      tone: "success",
      title: "3 moved to In Progress",
      remainingIds: [],
    });
  });

  void test("groups identical readiness refusals and keeps failed items selected", () => {
    const report = formatBulkOutcome(
      { type: "status", label: "In Progress" },
      5,
      [
        {
          id: "id-12",
          key: "PAY-12",
          reason:
            "PAY-12 is not ready to start: outstanding checks: Engineering approval.",
        },
        {
          id: "id-14",
          key: "PAY-14",
          reason:
            "PAY-14 is not ready to start: outstanding checks: Engineering approval.",
        },
      ],
    );
    assert.equal(report.tone, "error");
    assert.equal(report.title, "3 of 5 moved to In Progress");
    assert.equal(
      report.description,
      "PAY-12 and PAY-14 are not ready to start: outstanding checks: Engineering approval.",
    );
    assert.deepEqual(report.remainingIds, ["id-12", "id-14"]);
  });

  void test("preserves distinct server reasons per item", () => {
    const report = formatBulkOutcome(
      { type: "status", label: "In Progress" },
      4,
      [
        {
          id: "id-1",
          key: "PAY-1",
          reason:
            "PAY-1 is not ready to start: outstanding checks: Engineering approval.",
        },
        {
          id: "id-2",
          key: "PAY-2",
          reason: "You do not have permission to change properties.",
        },
      ],
    );
    assert.equal(report.title, "2 of 4 moved to In Progress");
    assert.equal(
      report.description,
      "PAY-1 is not ready to start: outstanding checks: Engineering approval. PAY-2: You do not have permission to change properties.",
    );
    assert.deepEqual(report.remainingIds, ["id-1", "id-2"]);
  });

  void test("names every failed item past three distinct reasons", () => {
    const failures = ["A", "B", "C", "D", "E"].map((reason, index) => ({
      id: `id-${index}`,
      key: `PAY-${index}`,
      reason,
    }));
    const report = formatBulkOutcome({ type: "archive" }, 6, failures);
    assert.equal(report.title, "1 of 6 archived");
    for (const failure of failures)
      assert.ok(report.description?.includes(failure.key), failure.key);
    assert.deepEqual(
      report.remainingIds,
      failures.map((failure) => failure.id),
    );
  });

  void test("formats total failure clearly", () => {
    const single = formatBulkOutcome({ type: "archive" }, 1, [
      { id: "id-1", key: "PAY-1", reason: "You cannot archive items." },
    ]);
    assert.equal(single.title, "Change not applied");
    assert.equal(single.description, "PAY-1: You cannot archive items.");
    assert.deepEqual(single.remainingIds, ["id-1"]);

    const multi = formatBulkOutcome({ type: "restore" }, 2, [
      { id: "id-1", key: "PAY-1", reason: "Forbidden" },
      { id: "id-2", key: "PAY-2", reason: "Forbidden" },
    ]);
    assert.equal(multi.title, "0 of 2 restored");
    assert.equal(multi.description, "PAY-1 and PAY-2: Forbidden");
    assert.deepEqual(multi.remainingIds, ["id-1", "id-2"]);
  });
});
