import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  Directory,
  ProjectVisibility,
} from "@lictory/core/contracts/protocol";
import {
  lastAdministrator,
  listedPeople,
} from "@lictory/platform/components/settings/project-rights";

const directory = (
  visibility: ProjectVisibility,
  roles: Record<string, "admin" | "member">,
) => ({
  projects: [{ id: "p", visibility }] as Directory["projects"],
  projectMembers: Object.entries(roles).map(([userId, role]) => ({
    projectId: "p",
    userId,
    role,
  })) as Directory["projectMembers"],
  members: [
    { id: "owner", name: "Ada", role: "admin" },
    { id: "ben", name: "Ben", role: "member" },
    { id: "cleo", name: "Cleo", role: "member" },
  ] as Directory["members"],
});

void test("only a members-only project holds on to its last administrator", () => {
  const roles = { ben: "admin", cleo: "member" } as const;
  assert.equal(lastAdministrator(directory("members", roles), "p"), "ben");
  assert.equal(lastAdministrator(directory("organization", roles), "p"), null);
  assert.equal(
    lastAdministrator(
      directory("members", { ben: "admin", cleo: "admin" }),
      "p",
    ),
    null,
  );
});

void test("organization administrators are listed only where they can read", () => {
  const ids = (visibility: ProjectVisibility) =>
    listedPeople(
      directory(visibility, { cleo: "admin", ben: "member" }),
      "p",
    ).map((m) => m.id);
  assert.deepEqual(ids("organization"), ["ben", "cleo", "owner"]);
  assert.deepEqual(ids("members"), ["ben", "cleo"]);
});
