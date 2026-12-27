// One line of a unified diff as a review shows it: what kind of line it is
// and its number in the old and the new file, read from the hunk headers
// (`@@ -12,4 +12,6 @@`). Context lines carry both numbers, additions only the
// new one, deletions only the old one, and headers neither.
export type PatchLine = {
  kind: "hunk" | "add" | "delete" | "context" | "note";
  text: string;
  old?: number;
  new?: number;
};

const hunkHeader = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

// A code host sends the hunks alone; a machine's patch is Git's own, whose
// file headers only matter when nothing else changed (a pure rename).
export function numberPatch(patch: string): PatchLine[] {
  let old = 0;
  let next = 0;
  let header = false;
  const hunks = /^@@ /m.test(patch);
  return patch
    .replace(/\n$/, "")
    .split("\n")
    .flatMap((text): PatchLine[] => {
      const hunk = hunkHeader.exec(text);
      if (hunk) {
        header = false;
        old = Number(hunk[1]);
        next = Number(hunk[2]);
        return [{ kind: "hunk", text }];
      }
      // Every line of content begins with a sign, so only Git's header does this.
      if (text.startsWith("diff --git ")) header = true;
      if (header) return hunks ? [] : [{ kind: "note", text }];
      // "\ No newline at end of file" belongs to the line above it.
      if (text.startsWith("\\")) return [{ kind: "note", text }];
      if (text.startsWith("+")) return [{ kind: "add", text, new: next++ }];
      if (text.startsWith("-")) return [{ kind: "delete", text, old: old++ }];
      return [{ kind: "context", text, old: old++, new: next++ }];
    });
}

// A session's `git diff` split by file: each file's hunks (from its first
// `@@`; null when it has none, as for a binary file or a pure rename) and
// whether git called it binary. A diff that `boundEvent` cut short loses its
// last, incomplete file.
export type FilePatch = { hunks: string | null; binary: boolean };

const cutMarker = /\n… \(\d+ more characters\)$/;

export function splitDiff(diff: string): Map<string, FilePatch> {
  const sections = diff
    .split(/^(?=diff --git )/m)
    .filter((section) => section.startsWith("diff --git "));
  if (cutMarker.test(diff)) sections.pop();
  const files = new Map<string, FilePatch>();
  for (const section of sections) {
    const lines = section.replace(/\n$/, "").split("\n");
    const path = sectionPath(lines);
    if (path === null) continue;
    const hunk = lines.findIndex((line) => line.startsWith("@@"));
    files.set(path, {
      hunks: hunk < 0 ? null : lines.slice(hunk).join("\n"),
      binary: lines.some(
        (line) =>
          line.startsWith("Binary files ") || line === "GIT binary patch",
      ),
    });
  }
  return files;
}

function sectionPath(lines: string[]) {
  const renamed = lines.find((line) => line.startsWith("rename to "));
  if (renamed) return renamed.slice("rename to ".length);
  // `diff --git a/<path> b/<path>`: the same path twice.
  const header = lines[0]!.slice("diff --git ".length);
  const length = (header.length - 5) / 2;
  const path = header.slice(2, 2 + length);
  return Number.isInteger(length) && header === `a/${path} b/${path}`
    ? path
    : null;
}

// What a changed file in a session shows: its diff, that it is binary, that
// the runner's diff left it out (it counts lines, or other files have a
// diff, but it has none), or nothing (a harness's own list of edits).
export type FileDiff =
  | { kind: "diff"; hunks: string }
  | { kind: "binary" }
  | { kind: "too large" }
  | null;

export function fileDiff(
  change: { path?: string; additions?: number; deletions?: number },
  patches: ReadonlyMap<string, FilePatch> | null,
): FileDiff {
  const patch = patches?.get(change.path ?? "");
  if (patch?.hunks) return { kind: "diff", hunks: patch.hunks };
  if (patch?.binary) return { kind: "binary" };
  if (patch) return null;
  const lines = (change.additions ?? 0) + (change.deletions ?? 0);
  return patches || lines > 0 ? { kind: "too large" } : null;
}
