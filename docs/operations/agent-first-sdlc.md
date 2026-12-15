# Agent-first SDLC plan

How Lictory's development lifecycle changes so coding agents ship good
changes without a person watching every attempt. Recurring judgment moves as
high as it can go: architecture and APIs, then checks that fail in CI, then
agent rules, and never only review comments. Every step below names the
command, check or artifact that proves it is done.

Measured on main at `cc70f4b6` (2026-12-15).

## What exists today

| Layer                     | What is there                                                                                                                                                                                | Where                                                                                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Architecture              | Declared state machines (`requireStep`/`allows`), one write path (`applyMutation`), capability checks, adapters                                                                              | `packages/core/src/contracts/state-machines.ts`, [state machines](../internals/state-machines.md), root `AGENTS.md` rules 1–12 |
| Static checks             | `bun run check`: toolchain, typecheck, typed ESLint (`reportUnusedDisableDirectives: "error"`), Prettier, knip, PR assets, generated configuration and MCP references                        | `scripts/check.ts`, `eslint.config.mjs`, `package.json`                                                                        |
| Tests                     | 222 unit/domain test files (`bun run test:domain`), 85 browser specs (`bun run test:e2e`, shards balanced by `scripts/e2e-selection.ts`)                                                     | `**/*.test.ts`, `tests/`                                                                                                       |
| Full gate                 | `bun run verify`: install, audit, check, db:check, db:migrate, test:domain, Playwright, test:e2e against a disposable PostgreSQL and Mailpit; a test keeps it word for word with the runbook | `scripts/verify.ts`, `packages/core/src/release/verify-command.test.ts`                                                        |
| CI                        | `ci.yml` (static ×4, domain, browser, trial, clients, verify), nightly build/publish/trial, release promotes a verified nightly, CodeQL, gitleaks, dependency review, workflow lint          | `.github/workflows/`                                                                                                           |
| Prose → checks            | PR #435 cut `AGENTS.md` from 28 KB to 6 KB and added `publication.test.ts`; `writing`/`ui-conventions` tests were later removed as low-signal (PR #440)                                      | `packages/core/src/db/publication.test.ts`                                                                                     |
| Recurring failure → check | The image tracer broke twice (#345, #436); #436 made the rule executable                                                                                                                     | `deploy/docker/src/optional-dependencies.mjs` (`bundledOptional`) and its test                                                 |
| Agent rules               | Root `AGENTS.md` (6.0 KB), workspace `AGENTS.md` (docs 0.8, marketing 1.1, platform 3.0 KB), skills `lictory-product`, `test-lictory-app`                                                    | `.agents/skills/`                                                                                                              |
| Hands and eyes            | `test-lictory-app` skill (disposable DB, Mailpit sign-up, Playwright), `bun run dev:env` for parallel checkouts                                                                              | `.agents/skills/test-lictory-app/SKILL.md`, `scripts/dev-env.ts`                                                               |

Suppressions (tracked `*.{ts,tsx,js,mjs,cjs}`):

| Pattern                                         | Count                                                                    | Notes                                                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eslint-disable*`                               | 52 directives in 31 files, 31 without a `-- reason`                      | 24 `react-hooks/exhaustive-deps` (6 in vendored stageshow), 7 `react-hooks/set-state-in-effect`, 6 `@typescript-eslint/only-throw-error` (all `apps/platform/src/router.tsx`), 16 `jsx-a11y/*`, 1 `@next/next/no-img-element` |
| `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` | 0                                                                        |                                                                                                                                                                                                                               |
| `any`                                           | 2 casts, both in vendored `apps/marketing/src/vendor/stageshow/clock.ts` |                                                                                                                                                                                                                               |
| `as unknown as`                                 | 165 (123 in tests and helpers)                                           | double cast that skips the type checker; the most copyable escape hatch left                                                                                                                                                  |

History (937 commits): 2 reverts (OpenTelemetry 3, #405), 0 `fixup!` commits,
237 `fix` vs 227 `feat`. Since 2026-10-15 the highest-churn scope is Spaces
(29 `fix(spaces)` vs 24 `feat(spaces)`), then CLI (14 fixes) and deploy (13),
and 7 commits name a flake or race.

## Sources mapped to Lictory

| Idea                      | Lictory today                                                                        | Gap                                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Inverted pyramid          | Strong top: state machines, write path, publication test, verify                     | Several `apps/platform/AGENTS.md` rules are mechanical (no hand-written `role`/`aria-checked`/`aria-selected`, only `lib/desktop-bridge.ts` calls `setBadge`, no `!important`) but live as prose |
| Codebase as memory        | `reportUnusedDisableDirectives` removes dead directives                              | Nothing stopped new directives; 31 lack a reason although [accessibility](../internals/accessibility.md) asks for one; 165 `as unknown as`                                                       |
| Hands and eyes            | Skill + `bun run verify` + browser suite                                             | No driving CLI or feature map: an agent reads a skill and assembles the database, server and route itself; evidence per domain is not defined                                                    |
| Formal / property testing | Declared machines and their table test                                               | No property tests (no `fast-check`), no model of leases or projection consistency; statecharts not rendered                                                                                      |
| Rules ablation            | #435/#440 cut prose and low-signal tests by judgment                                 | No measured with/without comparison for any rule or skill                                                                                                                                        |
| Trusted loop              | Factory dispatcher, claims, Definition of Done, Autopilot policy (person-configured) | Nightly and flake failures are triaged by hand; no rule that a recurring fix adds a check                                                                                                        |

## Phases

Status: ✅ done in this pull request, ⏳ future work.

### Phase 0: ratchet what already exists

| #   | Step                                                                                                                                                                                                                                          | Verified by                                                                                                                                                                                      | Status |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| 0.1 | This plan, linked from `docs/README.md`                                                                                                                                                                                                       | `bun run format:check`; docs index lists it                                                                                                                                                      | ✅     |
| 0.2 | Suppression ratchet: counts `eslint-disable*` directives per rule and `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`; fails on any new one, on a new directive without `-- reason`, and when a count falls without the allowance being lowered | `bun test packages/core/src/release/suppressions.test.ts`; runs in `test:domain` and the CI domain job; cold-started (passes on main, fails on an added directive and on an unlowered allowance) | ✅     |

### Phase 1: prune what agents copy

| #   | Step                                                                                                                                                                                                                                       | Verified by                                                           | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ------ |
| 1.1 | Give each of the 31 reasonless directives a reason or remove it                                                                                                                                                                            | `allowedWithoutReason` in the ratchet reaches 0                       | ⏳     |
| 1.2 | `router.tsx` throws TanStack Router redirects: allow those types in `only-throw-error`'s config, delete the 6 directives                                                                                                                   | ratchet entry removed; `bun run lint`                                 | ⏳     |
| 1.3 | Exclude vendored stageshow from the hooks rules by config; replace the other 18 `exhaustive-deps` and 7 `set-state-in-effect` directives with `useEffectEvent` or derived state                                                            | ratchet counts fall to 0; `bun run test:e2e` for the touched screens  | ⏳     |
| 1.4 | Ratchet `as unknown as` (count outside tests, then inside); typed fixture builders for tests                                                                                                                                               | ratchet extended; count only falls                                    | ⏳     |
| 1.5 | Promote `apps/platform/AGENTS.md` mechanical rules to ESLint (`no-restricted-syntax` on hand-written `role`/`aria-checked`/`aria-selected`, `setBadge` outside `lib/desktop-bridge.ts`, `!` Tailwind modifiers) and delete the prose lines | each rule cold-started on a deliberate violation; `AGENTS.md` shorter | ⏳     |

### Phase 2: hands and eyes

| #   | Step                                                                                                                                                                                                                                                                                                                            | Verified by                                                                                                                   | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| 2.1 | Feature map generated from `nav-registry.tsx` and the router: feature → route → seed → e2e spec                                                                                                                                                                                                                                 | `bun scripts/feature-map.ts --check` in `check:rest`, like the configuration reference                                        | ⏳     |
| 2.2 | Driving CLI for Spaces (highest fix churn): disposable database (reuse `scripts/verify.ts`), seed via `tests/helpers/seed.ts`, start the app, open the feature, save screenshot, Playwright trace and video                                                                                                                     | an agent new to the repo runs it from a clean worktree and its artifact shows the changed page, not a neighbor                | ⏳     |
| 2.3 | Evidence by domain, required on agent pull requests: UI → trace and screenshot or video on the PR (never committed, `check-pr-assets`); domain and sync → domain test that fails before the fix; worker/outbox → rerun-is-idempotent test; deploy → nightly trial; performance → `scripts/benchmark-write-path.ts` before/after | the Definition of Done (`packages/core/src/claims/definition-of-done.ts`) lists the evidence kind and refuses Done without it | ⏳     |

### Phase 3: verify state-heavy flows, skip CRUD and UI

| #   | Step                                                                                                                                                                                                                                                                       | Verified by                                                                                                      | Status |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| 3.1 | Projection consistency (sync): property test that random `applyMutation` sequences leave the incremental projections equal to a rebuild (`scripts/rebuild-projections.ts`), tenant scope included                                                                          | new test in `packages/core/src/domain`, seeded and reproducible; one deliberately broken projection write caught | ⏳     |
| 3.2 | Claims, leases and dispatcher: property test over interleaved claim, renew, expire, release, question and follow-up; invariants: one live lease per item, no dispatch to work a person holds, no duplicate follow-up. Escalate to a P or TLA+ model only if it finds a bug | test in `packages/core/src/claims`; an injected double-lease caught                                              | ⏳     |
| 3.3 | Render each declared machine in `state-machines.ts` as a generated statechart in [state machines](../internals/state-machines.md)                                                                                                                                          | `--check` mode fails when a table changes without the chart                                                      | ⏳     |

Skipped on purpose: settings and CRUD screens, copy, layout. Lint, domain
tests and the browser suite cost less there.

### Phase 4: ablate rules

| #   | Step                                                                                                                                                                                                                                                | Verified by                                                                    | Status |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------ |
| 4.1 | Pick 6 merged pull requests as tasks (re-implemented from their parent commit); run each 3× with and without: the `apps/platform/AGENTS.md` ui-sdk section, root rule 7 (already enforced by `state-machines.test.ts`), the `lictory-product` skill | results table: `bun run verify` pass rate, review findings, rule-specific grep | ⏳     |
| 4.2 | Delete what changes nothing; turn what helps into a check where possible                                                                                                                                                                            | `AGENTS.md`/skill diff citing 4.1                                              | ⏳     |

### Phase 5: one small loop, then the meta-loop

| #   | Step                                                                                                                                                                                                                                            | Verified by                                                                        | Status |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| 5.1 | Triage-to-evidence for red nightlies and flakes: an agent reproduces with `bun run verify --only <step>` or a `workflow_dispatch` full suite, and opens a pull request whose evidence is the failing run, then the passing one. A person merges | 4 consecutive nightly failures handled this way; time to green recorded            | ⏳     |
| 5.2 | Meta-loop: a fix for a failure that happened before adds or tightens a check (the #345 → #436 tracer pattern)                                                                                                                                   | share of `fix` pull requests that touch a test or lint config, tracked per release | ⏳     |
| 5.3 | Only after 5.1 holds: a narrow autonomous lane for dev-dependency patch updates under a person-configured Autopilot policy                                                                                                                      | every required check green, nightly trial green after merge                        | ⏳     |

## Rules for executing this plan

- Name the evidence before the change, then attach it.
- A new check cleans up every existing violation or ratchets it; no new
  suppressions.
- No new prose where a type, lint rule or test can hold the rule.
- Cold-start every new check or tool: it passes on the tree and fails on a
  deliberate violation.
- One small pull request per step.
