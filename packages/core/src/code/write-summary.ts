import type { CodeWriteKind } from "@lictory/core/db/code-schema";
import { tr, trServer } from "@lictory/core/i18n/text";

// What a queued write does, in the words a person reads next to its status.
export function writeSummary(
  kind: CodeWriteKind,
  payload: Record<string, unknown>,
): string {
  const text = (key: string) =>
    typeof payload[key] === "string" ? payload[key] : "";
  const pullRequest =
    typeof payload.number === "number"
      ? `#${payload.number}`
      : tr("the pull request");
  switch (kind) {
    case "create_branch":
      return text("from")
        ? tr("Create branch {name} from {base}", {
            name: text("name"),
            base: text("from"),
          })
        : tr("Create branch {name} from the default branch", {
            name: text("name"),
          });
    case "open_pull_request":
      return tr("Open a pull request from {head} into {base}", {
        head: text("head"),
        base: text("base"),
      });
    case "comment":
      return tr("Comment on {pullRequest}", { pullRequest });
    case "request_review":
      return tr("Request a review of {pullRequest} from {names}", {
        pullRequest,
        names: (Array.isArray(payload.reviewers) ? payload.reviewers : []).join(
          ", ",
        ),
      });
    case "merge":
      return tr("Merge {pullRequest} ({method})", {
        pullRequest,
        method: text("method") || "merge",
      });
    case "close":
      return tr("Close {pullRequest}", { pullRequest });
    case "reopen":
      return tr("Reopen {pullRequest}", { pullRequest });
  }
}

// A stored summary in the reader's language. The shortest ones ("Close #12")
// are too short for `trServer` to recognise, so they are written again.
export function summaryText({
  kind,
  summary,
}: {
  kind: CodeWriteKind;
  summary: string;
}) {
  if (!["merge", "close", "reopen", "comment"].includes(kind))
    return trServer(summary);
  const [, number] = /#(\d+)/.exec(summary) ?? [];
  return writeSummary(kind, {
    number: number ? Number(number) : undefined,
    method: /\((\w+)\)$/.exec(summary)?.[1],
  });
}
