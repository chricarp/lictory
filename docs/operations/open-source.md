# Repository administration

Lictory is distributed as self-hosted software under the root MIT license.
Contribution terms are in [CONTRIBUTING.md](../../CONTRIBUTING.md); ownership
declarations and bundled-material provenance are in
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md). Those are the sources
of truth rather than a second licensing discussion here. Packages remain
`private` to prevent accidental package publication.

This runbook covers repository settings and distribution checks. It does not
certify that an artifact is safe to publish. Keep completion evidence in the
release record, tied to the exact commit and artifact digests.

## Public distribution

The repository [chricarp/lictory](https://github.com/chricarp/lictory) is
public. These release images on GitHub Container Registry are public as well:

- `ghcr.io/chricarp/lictory-api`
- `ghcr.io/chricarp/lictory-proxy`
- `ghcr.io/chricarp/lictory-migrate`
- `ghcr.io/chricarp/lictory-marketing`
- `ghcr.io/chricarp/lictory-ops`

Security reports go through GitHub's private vulnerability reporting, as
described in [SECURITY.md](../../.github/SECURITY.md).

Everything pushed to the repository or registry is published. For each change
and release:

- Review the rights to contributed code, artwork and fixtures. Preserve the
  project license and each bundled material's required notices.
- Inventory the exact distributed dependency binaries, Linux variants and
  container layers. `bun run licenses:report /tmp/lictory-licenses` inventories
  the installed tree, not every release artifact; see the notices for its limits.
  Every release attaches that report for its source and an SPDX SBOM per image
  and platform, the container-level inventory
  ([signatures and attestations](releases.md#signatures-and-attestations)).
  The machine downloads and desktop packages attached to every release embed
  the Bun runtime or Electron (whose license files ship inside each desktop
  package; check that Bun's notices are honored for the machine program) and the
  bundled JavaScript packages, which that report inventories.
- Keep credentials, personal data, customer content and internal hostnames out
  of commits, release assets, Actions logs/artifacts, images/layers and
  issue/PR attachments. Keep findings outside Git and revoke an exposed
  credential before cleaning it up.
- Keep a clean checkout working without private dependencies, personal files or
  paid integrations: core review with a self-hosted model, native delivery, migrations,
  the published installer, backup and restoration. Record the full local
  [verification sequence](development.md#full-verification-before-a-pull-request).
- Old tags and images may predate the current license and notices. Review them
  independently before republishing or promoting them.
- Delete hosted-era GitHub environments and variables only after confirming
  they are unused from deployment history and current workflows.

Documentation screenshots belong in `apps/docs/public/screenshots`, use
fictional data and explain current behavior. PR-only evidence belongs on the PR.
Neither is proof that the other publication checks are complete.

## GitHub configuration

Repository settings are live state. Verify them in GitHub; do not treat a
snapshot in a Markdown file as evidence that protection is enabled.

- Protect `main` and maintained release branches against deletion and force
  pushes. Require PRs, resolved conversations, **Verify** and **Conventional PR
  title**. Add CODEOWNERS approval when an independent reviewer is available;
  record any necessary sole-maintainer bypass narrowly and audit its use.
- Prefer squash merges with the conventional PR title. Preserve maintenance
  ancestry as described in [releases](releases.md). Delete merged topic branches.
- Default Actions tokens to read-only. Workflows triggered by fork pull
  requests require maintainer approval for all external contributors. Run
  untrusted PR code on disposable runners without deployment secrets.
  Keep third-party actions pinned to full commit SHAs.
- Keep the title workflow on `pull_request` with a read-only token and no
  secrets: never execute PR code or title/body text. Avoid
  `pull_request_target`, which GitHub blocks on public repositories by
  default. Review reusable workflows, `workflow_run` and artifact consumption
  for trust boundaries.
- Restrict `release` and `websites` environment branches to `main`, with
  required reviewers if appropriate. `RELEASE_MANAGERS` controls who may
  release; when unset only the owner can. See [release access](releases.md#who-can-release)
  and [website credentials](websites.md#github-configuration). Restrict the
  optional `desktop-signing` environment, which holds the desktop app's
  signing certificates, to `main` and `release/*`
  ([machine and desktop app](releases.md#machine-and-desktop-app)).
- Secret scanning, push protection and private vulnerability reporting are on.
  Keep dependency and security alerts enabled. Verify who receives reports; the
  code of conduct documents the sole-maintainer reporting limitation.
- Apply labels through **Repository labels**, which updates `.github/labels.json`
  entries without deleting other labels. Keep `release:stable-api` for its
  documented release semantics.

## Security scanning

| Workflow                | Scope                                                            |
| ----------------------- | ---------------------------------------------------------------- |
| `codeql.yml`            | TypeScript and Actions, security-extended                        |
| `dependency-review.yml` | Dependency, workflow and image changes; high/critical advisories |
| `scorecard.yml`         | OpenSSF Scorecard                                                |
| `workflow-lint.yml`     | actionlint and zizmor for workflow changes                       |
| `gitleaks.yml`          | Added PR commits; full history on manual dispatch                |

The first three are guarded to run only on a public repository, so they run on
this one. Reviewed suppressions belong in `.github/zizmor.yml` or inline with a
reason; reviewed secret-scanner false positives use `.gitleaksignore`
fingerprints.

PR CI runs static checks and selects domain and browser smoke tests by changed
paths. Nightly runs every browser workflow. Neither replaces the complete local
verification gate in the development runbook.

Dependabot updates pinned image digests. Check variable-default image references
in deployment Compose files by hand when it cannot recognize them.

## Triage and review

Start reports with `needs-triage`; use `needs-information` for missing context
and `accepted` only after explicit scope agreement. `good first issue` needs a
bounded problem and verification guidance. Avoid automatic stale closure of
unresolved defects. See [contributing](../../CONTRIBUTING.md) for scope and
review requirements, [support](../../SUPPORT.md) for help and
[governance](../../GOVERNANCE.md) for decisions and maintainership.
