import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { tr } from "@lictory/core/i18n/text";

// GitLab calls them merge requests; Lictory's own are changes.
export const changeNoun = (provider: CodePullRequestEntity["provider"]) =>
  provider === "lictory"
    ? tr("change")
    : provider === "gitlab"
      ? tr("merge request")
      : tr("pull request");
