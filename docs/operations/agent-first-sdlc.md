# Agent-first SDLC plan

How Lictory's development lifecycle changes so coding agents ship good
changes without a person watching every attempt. Recurring judgment moves as
high as it can go: architecture and APIs, then checks that fail in CI, then
agent rules, and never only review comments. Every step below names the
command, check or artifact that proves it is done, or says that the step
defines it.

Measured on main at `cc70f4b6` (2026-12-15).

## What exists today

| Layer                     | What is there                                                                                                                                                                                                          | Where                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Architecture              | Declared state machines (`requireStep`/`allows`), one write path (`applyMutation`), capability checks, adapters                                                                                                        | `packages/core/src/contracts/state-machines.ts`, [state machines](../internals/state-machines.md), root `AGENTS.md` rules 1–12 |
| Static checks             | `bun run check`: toolchain, typecheck, typed ESLint (`reportUnusedDisableDirectives: "error"`), Prettier, knip, PR assets, generated configuration and MCP references                                                  | `scripts/check.ts`, `eslint.config.mjs`, `package.json`                                                                        |
| Tests                     | 222 unit/domain test files (`bun run test:domain`), 85 browser specs (`bun run test:e2e`, shards balanced by `scripts/e2e-selection.ts`)                                                                               | `**/*.test.ts`, `tests/`                                                                                                       |
| Full gate                 | `bun run verify`: install, audit, check, db:check, db:migrate, test:domain, Playwright, test:e2e against a disposable PostgreSQL and Mailpit; a test keeps it word for word with the runbook                           | `scripts/verify.ts`, `packages/core/src/release/verify-command.test.ts`                                                        |
| CI                        | `ci.yml` (static ×4, domain, browser, trial, clients, verify; drafts run only the static checks), nightly build/publish/trial, release promotes a verified nightly, CodeQL, gitleaks, dependency review, workflow lint | `.github/workflows/`                                                                                                           |
| Prose → checks            | PR #435 cut `AGENTS.md` from 28 KB to 6 KB and added `publication.test.ts`; `writing`/`ui-conventions` tests were later removed as low-signal (PR #440)                                                                | `packages/core/src/db/publication.test.ts`                                                                                     |
| Recurring failure → check | The image tracer broke twice (#345, #436); #436 made the rule executable                                                                                                                                               | `deploy/docker/src/optional-dependencies.mjs` (`bundledOptional`) and its test                                                 |
| Agent rules               | Root `AGENTS.md` (6.0 KB), workspace `AGENTS.md` (docs 0.8, marketing 1.1, platform 3.0 KB), skills `lictory-product`, `test-lictory-app`                                                                              | `.agents/skills/`                                                                                                              |
| Hands and eyes            | `test-lictory-app` skill (disposable DB, Mailpit sign-up, Playwright), `bun run dev:env` for parallel checkouts; no driving CLI or feature map                                                                         | `.agents/skills/test-lictory-app/SKILL.md`, `scripts/dev-env.ts`                                                               |

Suppressions in tracked `*.{ts,tsx,js,mjs,cjs}`:

- ESLint: 47 directives (48 rule suppressions) in 31 linted files, 25 without
  a `-- reason`; per-rule counts are the `allowed` table in
  `packages/core/src/release/suppressions.test.ts`. The largest groups are
  `react-hooks/exhaustive-deps` (18), `jsx-a11y/*` (16) and
  `@typescript-eslint/only-throw-error` (6, all in
  `apps/platform/src/router.tsx`). Six more sit in vendored stageshow, which
  ESLint ignores.
- `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`: none. `any`: two casts,
  both in vendored stageshow.
- `as unknown as`: 165 (123 in tests and helpers), a double cast past the type
  checker and the most copyable escape hatch left.

History (937 commits): 2 reverts (OpenTelemetry 3, #405), 0 `fixup!` commits,
237 `fix` vs 227 `feat`. Since 2026-10-15 the highest-churn scope is Spaces
(29 `fix(spaces)` vs 24 `feat(spaces)`), then CLI (14 fixes) and deploy (13),
and 7 commits name a flake or race. Nightly and flake failures are triaged by
hand.

## Phases

Status: ✅ done in this pull request, 🔧 tooling done and the proof still to come, ⏳ future work.
The inventory above is the baseline before these steps.

### Phase 0: ratchet what already exists

| #   | Step                                                                                                                                                                                                                                                      | Verified by                                                                                                                                                                                               | Status |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 0.1 | This plan, linked from `docs/README.md`                                                                                                                                                                                                                   | `bun run format:check`; docs index lists it                                                                                                                                                               | ✅     |
| 0.2 | Suppression ratchet: ESLint directives per rule in files ESLint lints, `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` everywhere; fails on any new one, on a new directive without `-- reason`, and when a count falls without the allowance being lowered | `bun test packages/core/src/release/suppressions.test.ts`; runs in `bun run check:rest` (CI static job, drafts included) and `test:domain`; cold-started on line, multi-line block, `/**` and `///` forms | ✅     |

### Phase 1: prune what agents copy

| #   | Step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Verified by                                                                                 | Status |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------ |
| 1.1 | Give each of the 25 reasonless directives a reason or remove it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `allowedWithoutReason` in the ratchet reaches 0                                             | ✅     |
| 1.2 | `apps/platform/src/router.tsx` throws TanStack Router redirects: allow those types in `only-throw-error`'s config, delete the 6 directives                                                                                                                                                                                                                                                                                                                                                                                                                           | ratchet entry removed; `bun run lint`                                                       | ✅     |
| 1.3 | Replace the 18 `exhaustive-deps` and 7 `set-state-in-effect` directives with `useEffectEvent` or derived state                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ratchet entries removed; `bun run test:e2e` for the touched screens                         | ✅     |
| 1.4 | Ratchet `as unknown as` outside tests, then inside; typed fixture builders for tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | the ratchet test fails on one added cast (cold start), and its allowance only falls         | ✅     |
| 1.5 | Turn `apps/platform/AGENTS.md`'s mechanical rules into ESLint rules and delete their prose: widget `role` values (`checkbox`, `radio`, `option`, `tab`, `switch`, `menuitem*`, `listbox`, `menu`) and `aria-checked`/`aria-selected` written by hand, with the documented hand-rolled exceptions (Tiptap suggestion list, pane resizer, Litto dock phone sheet, row preview card) allowed by file; `setBadge` outside `apps/platform/src/lib/desktop-bridge.ts`. CSS `!important` (9 declarations in `apps/platform` and `packages/ui` CSS) is a separate grep check | each rule fails on a deliberate violation and passes on the exceptions; `AGENTS.md` shorter | ✅     |

### Phase 2: hands and eyes

| #   | Step                                                                                                                                                                                                                                                                                                                                          | Verified by                                                                                                                                                                            | Status |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 2.1 | Feature map generated from `apps/platform/src/components/shell/nav-registry.tsx` and the router: feature → route → seed → e2e spec                                                                                                                                                                                                            | `bun scripts/feature-map.ts --check` in `check:rest`, like the configuration reference                                                                                                 | ✅     |
| 2.2 | Driving CLI for Spaces (highest fix churn): disposable database (reuse `scripts/verify.ts`), seed via `tests/helpers/seed.ts`, start the app, open the feature, save screenshot, Playwright trace and video                                                                                                                                   | `bun scripts/drive.ts spaces --out <dir>` exits 0 and writes `trace.zip` and a screenshot whose URL is the feature map's route; an agent new to the repo runs it from a clean worktree | ✅     |
| 2.3 | Evidence kinds for Lictory's own pull requests: UI → trace and screenshot or video on the PR (never committed, `scripts/check-pr-assets.ts`); domain and sync → a domain test that fails before the fix; worker/outbox → a rerun-is-idempotent test; deploy → nightly trial; performance → `scripts/benchmark-write-path.ts` before and after | to be defined in the step (a check on the PR description, or a skill if no check fits)                                                                                                 | ✅     |

### Phase 3: verify state-heavy flows, skip CRUD and UI

| #   | Step                                                                                                                                                                                                                                                           | Verified by                                                                                                                                                                                | Status |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| 3.1 | Projection consistency (sync): property test that random `applyMutation` sequences leave the incremental projections equal to a rebuild (`scripts/rebuild-projections.ts`), tenant scope included. Adds a property-testing dev dependency (none today)         | `bun test --isolate packages/core/src/domain/projection-properties.test.ts` passes with a fixed seed and fails with a shrunk counterexample when one projection write is broken on purpose | ✅     |
| 3.2 | Claims, leases and dispatcher: property test over interleaved claim, renew, expire, release, question and follow-up; invariants: one live lease per item, no dispatch to work a person holds, no duplicate follow-up. A P or TLA+ model only if it finds a bug | `bun test --isolate packages/core/src/claims/lease-properties.test.ts` passes and fails on an injected double lease                                                                        | ✅     |
| 3.3 | Render each declared machine in `packages/core/src/contracts/state-machines.ts` as a generated statechart in [state machines](../internals/state-machines.md)                                                                                                  | `bun scripts/state-charts.ts --check` in `check:rest` fails when a table changes without its chart                                                                                         | ✅     |

Skipped on purpose: settings and CRUD screens, copy, layout. Lint, domain
tests and the browser suite cost less there.

### Phase 4: ablate rules

| #   | Step                                                                                                                                                                                                                                                                            | Verified by                                                                    | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------ |
| 4.1 | Pick 6 merged pull requests as tasks (re-implemented from their parent commit); run each 3× with and without: the `apps/platform/AGENTS.md` ui-sdk section, root rule 7 (already enforced by `packages/core/src/contracts/state-machines.test.ts`), the `lictory-product` skill | results table: `bun run verify` pass rate, review findings, rule-specific grep | ⏳     |
| 4.2 | Delete what changes nothing; turn what helps into a check where possible                                                                                                                                                                                                        | `AGENTS.md`/skill diff citing 4.1                                              | ⏳     |

### Phase 5: one small loop

| #   | Step                                                                                                                                                                                                                                            | Verified by                                                                                                                       | Status |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 5.1 | Triage-to-evidence for red nightlies and flakes: an agent reproduces with `bun run verify --only <step>` or a `workflow_dispatch` full suite, and opens a pull request whose evidence is the failing run, then the passing one. A person merges | for the next 4 nightly failures: an issue linking the red run, the fix pull request and the green run                             | 🔧     |
| 5.2 | Only after 5.1 holds: a narrow autonomous lane for dev-dependency patch updates under a person-configured Autopilot policy. Build-critical tools (`@vercel/nft`, `esbuild`, `typescript`, `eslint`, `next`, Playwright, Bun) stay out of it     | to be defined in the step: the policy's package list, and every required check plus the next nightly trial green after each merge | 🔧     |

### Where each step landed

- 1.1–1.3: router redirects allowed in `eslint.config.mjs`; all 18 `exhaustive-deps` and 5 of the 7 `set-state-in-effect` directives are gone (`useEffectEvent`, state derived during render); two `set-state-in-effect` directives stay, with a reason (the effect creates the collaboration session). `allowedWithoutReason` is 0.
- 1.4: `packages/core/src/release/casts.test.ts` ratchets `as unknown as` in production (36 → 6) and test code (125 → 16); `apps/runner/src/client.test-helper.ts` is a typed fake client.
- 1.5: `no-restricted-syntax` rules in `eslint.config.mjs` (widget roles, `aria-checked`/`aria-selected`, `setBadge`) and `packages/core/src/release/css-important.test.ts` (7 declarations; the 9 counted earlier included two comments).
- 2.1–2.2: `scripts/feature-map.ts` writes [the feature map](../internals/feature-map.md); `scripts/drive.ts` runs the `drive` Playwright project through `scripts/test-e2e.ts`, with private services from `scripts/private-services.ts`. Only Spaces has its own seed recipe so far.
- 2.3: an Evidence section in `.github/pull_request_template.md` and the table in `CONTRIBUTING.md`; no check on pull request descriptions.
- 3.1–3.2: `fast-check` in `packages/core`; both properties fail with a shrunk counterexample on an injected bug (a dropped relation removal, a double lease) and found no real bug.
- 3.3: `scripts/state-charts.ts` writes Mermaid charts into [state machines](../internals/state-machines.md).
- 5.1: the `triage-red-run` skill; the proof is the next four red nightlies.
- 5.2: a `development-patch` Dependabot group that leaves the build tools out. No automatic merge: that needs 5.1 to hold and a person to configure the policy.
- 4.1–4.2: not run; the ablation is about 108 agent runs and waits for the owner.

## Rules for executing this plan

- Name the evidence before the change, then attach it.
- A fix for a failure that happened before adds or tightens a check, as #436
  did for the image tracer.
- Cold-start every new check or tool: it passes on the tree and fails on a
  deliberate violation.
