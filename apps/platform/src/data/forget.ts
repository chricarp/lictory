import type { Command } from "@lictory/core/contracts/protocol";
import { recoveryPrefix } from "@lictory/platform/data/recovery";

// What this browser keeps for a person (unsent text, the last project, what
// they last looked at) goes with the project it belongs to when they leave
// it (docs/internals/project-access.md).

const prefix = "lictory:";

export type Readable = {
  projects: ReadonlySet<string>;
  items: ReadonlySet<string>;
  // Null while Spaces is still loading.
  spaces: ReadonlySet<string> | null;
  pages: ReadonlySet<string> | null;
};

// Entries whose key names something that is gone.
export function keysNaming(
  keys: readonly string[],
  gone: ReadonlySet<string>,
): string[] {
  const ids = [...gone];
  return ids.length
    ? keys.filter(
        (key) => key.startsWith(prefix) && ids.some((id) => key.includes(id)),
      )
    : [];
}

// Entries of an earlier visit for items and pages the person does not read
// (any more).
export function unreadableKeys(
  keys: readonly string[],
  userId: string,
  organizationId: string,
  readable: Readable,
): string[] {
  const kept = `${recoveryPrefix(userId)}${organizationId}:`;
  const branch = `${prefix}branch-draft:${userId}:${organizationId}:`;
  const missing = (key: string, start: string, ids: Readable["pages"]) =>
    key.startsWith(start) &&
    !!ids &&
    !ids.has(key.slice(start.length).split(":")[0]!);
  return keys.filter(
    (key) =>
      missing(key, `${kept}specification:`, readable.items) ||
      missing(key, `${kept}page:`, readable.pages) ||
      missing(key, branch, readable.items),
  );
}

// Whether what a command names is there for the person: text kept for a
// project they left is not offered back. `created`: items and projects
// whose own creation is kept too.
export function namesReadable(
  command: Command,
  readable: Readable,
  created: ReadonlySet<string> = new Set(),
): boolean {
  const names = (field: string, own: Command["type"]) => {
    const id = (command as Record<string, unknown>)[field];
    return command.type !== own && typeof id === "string" ? id : undefined;
  };
  const project = names("projectId", "createProject");
  const item = names("workItemId", "createWorkItem");
  const space = names("spaceId", "createSpace");
  const page = names("pageId", "createPage");
  return (
    (!project || readable.projects.has(project) || created.has(project)) &&
    (!item || readable.items.has(item) || created.has(item)) &&
    (!space || !readable.spaces || readable.spaces.has(space)) &&
    (!page || !readable.pages || readable.pages.has(page))
  );
}

export function forgetKeys(
  storage: Pick<Storage, "length" | "key" | "removeItem">,
  choose: (keys: string[]) => string[],
) {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key) keys.push(key);
  }
  for (const key of choose(keys)) storage.removeItem(key);
}
