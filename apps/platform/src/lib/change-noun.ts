import type { CodePullRequestEntity } from "@lictory/core/code/entities";

// GitLab calls them merge requests; Lictory's own are changes.
export const changeNoun = (provider: CodePullRequestEntity["provider"]) =>
  provider === "lictory"
    ? "change"
    : provider === "gitlab"
      ? "merge request"
      : "pull request";
