import type {
  CodeCheckRun,
  CodeChecksSummary,
} from "@lictory/core/code/provider";

// One state for a commit: any failure fails it, then anything pending, then
// success; no checks at all is `none`.
export function summarize(runs: CodeCheckRun[]): CodeChecksSummary {
  const state = runs.some((r) => r.state === "failure")
    ? "failure"
    : runs.some((r) => r.state === "pending")
      ? "pending"
      : runs.length
        ? "success"
        : "none";
  // Truncation must never keep a success and hide a namesake that did not pass.
  const visible =
    runs.length <= 100
      ? runs
      : runs
          .toSorted(
            (a, b) =>
              Number(a.state === "success") - Number(b.state === "success"),
          )
          .slice(0, 100);
  return { state, runs: visible };
}
