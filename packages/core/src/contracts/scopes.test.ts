import assert from "node:assert/strict";
import { test } from "node:test";
import { withScopes } from "@lictory/core/contracts/scopes";

void test("a row without scopes is what it was", () => {
  const data = { projectIds: ["open"] };
  assert.equal(withScopes({ data }), data);
  assert.equal(withScopes({ data, scopes: [] }), data);
});

void test("lists gain what each project is told, once", () => {
  const link = (projectId: string) => ({ projectId, workItemId: "i" });
  const data = { projectIds: ["open"], links: [link("open")] };
  assert.deepEqual(
    withScopes({
      data,
      scopes: [
        { data: { projectIds: ["a"], links: [link("a"), link("open")] } },
        { data: { projectIds: ["a", "b"], links: [link("b")] } },
      ],
    }),
    {
      projectIds: ["open", "a", "b"],
      links: [link("open"), link("a"), link("b")],
    },
  );
  // The synchronized row itself is not changed.
  assert.deepEqual(data, { projectIds: ["open"], links: [link("open")] });
});

void test("a single value is the project's", () => {
  assert.deepEqual(
    withScopes({
      data: { name: "Forge", homeProjectId: null, homeTeamId: null },
      scopes: [
        { data: { projectIds: [], homeProjectId: "a", homeTeamId: "t" } },
      ],
    }),
    { name: "Forge", projectIds: [], homeProjectId: "a", homeTeamId: "t" },
  );
});
