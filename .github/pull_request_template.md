<!--
Read CONTRIBUTING.md first. Solve one underlying problem per pull request.
Title: a conventional commit in plain language, e.g.
"fix(review): approvals no longer survive a material revision".
-->

## Problem

<!-- What is wrong or missing, and for whom? Expected behavior and reproduction steps where relevant. -->

## Change

<!-- The chosen behavior and how it solves the problem. Explain why changes in several areas belong to the same fix. -->

## Scope and agreement

<!-- Link the confirmed issue or the maintainer agreement on a proposal. For a small, obvious fix, explain why it qualifies without one. -->

## Tradeoffs

<!-- Alternatives considered, limits of this change, follow-ups. Delete if none. -->

## Affected surfaces

<!-- Tick what this change touches; explain each in Change or Verification. -->

- [ ] Permissions or organization boundaries
- [ ] Revisions, review workflow, approval validity or readiness checks
- [ ] Synchronization or realtime updates
- [ ] Database schema or migrations
- [ ] Notifications
- [ ] Lictory Intelligence or AI provider data
- [ ] Factory (agents, sessions, machines, claims, autonomy policy)
- [ ] Channels or Spaces
- [ ] External integrations (code hosts, Slack, email, storage)
- [ ] Audit history
- [ ] Responsive layout or accessibility
- [ ] Deployment (images, installer, `deploy/`)
- [ ] Performance of domain commands
- [ ] Documentation

## Evidence

<!--
Per ticked surface, from CONTRIBUTING.md#evidence-by-kind-of-change:
- Responsive layout or accessibility (any UI): before/after screenshots, a
  recording when interaction or timing matters, the Playwright trace
  (`--trace on`). Uploaded here, never committed.
- Permissions, revisions and approvals, synchronization, schema, audit history:
  the domain test that failed before the change and passes after it.
- Notifications, Factory, external integrations: the test showing a rerun
  changes nothing and sends nothing twice.
- Deployment: the laptop trial; after merge, link the next nightly's trial.
- Performance: scripts/benchmark-write-path.ts before and after.
-->

<!--
## Release notes
Optional user-facing summary for GitHub Releases (behavior changes and upgrade actions).
-->

## Verification

<!--
How you established the problem and checked the change, and what you observed.
Focused tests for the behavior, plus the full sequence from
docs/operations/development.md with results. State what you could not check.
-->

<!-- If an agent did the work, name the model and harness here. -->
