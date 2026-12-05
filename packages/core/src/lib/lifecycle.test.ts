import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lifecycleStage,
  refinementQueueStage,
  nextRefinementAction,
  readyForSelection,
} from "@lictory/core/lib/lifecycle";
import { deliveryIndex } from "@lictory/core/lib/work-items";
import type {
  RefinementState,
  StatusCategory,
} from "@lictory/core/contracts/protocol";

const delivery = deliveryIndex({
  types: [],
  teams: [],
  iterations: [],
  projectTypes: [],
  statuses: (
    ["backlog", "unstarted", "started", "done", "canceled"] as StatusCategory[]
  ).map((category, position) => ({
    id: category,
    projectId: "project",
    name: category,
    color: "gray",
    category,
    position,
    archivedAt: null,
  })),
});
const ready = {
  statusId: "backlog",
  refinementState: "ready" as RefinementState,
  archivedAt: null,
  committedRevisionId: null,
};
void test("ready means available before commitment, including tentative Todo", () => {
  assert.equal(readyForSelection(ready, delivery), true);
  assert.equal(
    readyForSelection({ ...ready, statusId: "unstarted" }, delivery),
    true,
  );
  assert.equal(
    readyForSelection({ ...ready, committedRevisionId: "accepted" }, delivery),
    false,
  );
  assert.equal(
    lifecycleStage({ ...ready, committedRevisionId: "accepted" }, delivery),
    "committed",
  );
  for (const statusId of ["started", "done", "canceled"])
    assert.equal(readyForSelection({ ...ready, statusId }, delivery), false);
  assert.equal(
    readyForSelection({ ...ready, archivedAt: "2026-10-30" }, delivery),
    false,
  );
});

void test("unready committed work keeps its delivery stage", () => {
  assert.equal(
    lifecycleStage(
      {
        ...ready,
        refinementState: "in_review",
        committedRevisionId: "accepted",
      },
      delivery,
    ),
    "committed",
  );
  assert.equal(
    lifecycleStage(
      { ...ready, statusId: "started", refinementState: "in_review" },
      delivery,
    ),
    "underway",
  );
  assert.equal(
    lifecycleStage(
      { ...ready, statusId: "done", refinementState: "draft" },
      delivery,
    ),
    "completed",
  );
  assert.equal(
    lifecycleStage({ ...ready, refinementState: "draft" }, delivery),
    "proposal",
  );
  assert.equal(
    lifecycleStage({ ...ready, refinementState: "refinement" }, delivery),
    "refinement",
  );
  assert.equal(
    lifecycleStage({ ...ready, refinementState: "in_review" }, delivery),
    "review",
  );
});

void test("next concern names the required responsibility and prioritizes blockers", () => {
  const item = {
    refinementState: "in_review" as const,
    blockingThreads: 0,
    readinessPassed: 2,
    readinessTotal: 4,
    reviews: [
      {
        id: "qa",
        responsibility: "QA",
        status: "requested",
        required: true,
        assigneeIds: [],
        approved: false,
      },
    ],
  };
  assert.match(nextRefinementAction(item), /Waiting on QA/);
  assert.match(
    nextRefinementAction({ ...item, blockingThreads: 1 }),
    /Resolve 1 blocking discussion/,
  );
  assert.match(
    nextRefinementAction({
      ...item,
      reviews: [{ ...item.reviews[0]!, status: "changes_requested" }],
    }),
    /Address changes requested by QA/,
  );
});

void test("later amendments stay in refinement while the accepted revision remains delivered", () => {
  const delivered = {
    ...ready,
    statusId: "done",
    committedRevisionId: "accepted",
    revisionId: "accepted",
    revisionNumber: 1,
  };
  assert.equal(refinementQueueStage(delivered, delivery), undefined);
  const amendment = {
    ...delivered,
    revisionId: "amendment",
    revisionNumber: 2,
    refinementState: "in_review" as const,
  };
  assert.equal(refinementQueueStage(amendment, delivery), "review");
  assert.equal(lifecycleStage(amendment, delivery), "completed");
  assert.equal(
    refinementQueueStage({ ...amendment, archivedAt: "2026-10-31" }, delivery),
    undefined,
  );
  assert.equal(
    refinementQueueStage({ ...delivered, refinementState: null }, delivery),
    undefined,
  );
});
