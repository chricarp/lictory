# State machines

Much of Lictory is things that move between a few states: a pull request is a
draft, then open, then merged; an iteration is planned, active, completed; an
export is queued, running, ready. The rule for which moves are possible must
live in one place. When it is written again in a command, a button and a tool
description, the copies drift: the button offers what the server refuses, and
an agent learns the rule only by being refused.

Every stored status has exactly one home. Which home depends on who moves it.

## Statuses people move: declared machines

A status that a person (or an agent acting for one) moves is declared in
`packages/core/src/contracts/state-machines.ts`: its states and what they
mean, the steps between them, the states each step is allowed from, and the
sentence a person reads when it is refused. Declared today: specification pull
requests, page pull requests, suggestions, reviews, the refinement state,
iterations and agents' claims on work items.

Three readers use the same table, so they cannot disagree:

- **The server refuses from it.** A command calls `requireStep(machine, state,
step)`. The refusal is a `DomainError` with the table's sentence and kind
  `invalid_state`: the entity is not in a state that allows this, so read it
  again instead of retrying.
- **The browser offers from it.** A component asks `machine.allows(state,
step)` to show or hide an action. It does not compare status literals to
  decide what is possible. Components written before the tables still do in
  places; move them to `allows` when you change them.
- **Agents read it.** Command descriptions take their sentence about states
  from `machine.rule(step)`, so MCP tools and Litto state the rule the server
  enforces.

The table knows states, not people. Who may take a step stays with the
capability checks of the command (see [capabilities](capabilities.md)). What
else must be true (required approvals, no conflicts, readiness evidence) stays
with the evaluation that owns it; a step being allowed from a state means only
that the state does not forbid it.

Some conventions of the table:

- A step marked `idempotent` accepts the state it leads to: marking a draft as
  draft changes nothing and is not an error. `allows` stays strict, so the
  browser never offers a step that would do nothing.
- A step marked `automatic` is taken by the server as a consequence of other
  facts and is never offered. Readiness is the example: nobody chooses
  `ready`; it follows from the checks, and a person cannot move a ready
  specification back while they pass.
- A state listed as `derived` is read from another column. Closing a pull
  request records a deletion time beside its status; `pullRequestState` and
  `pullRequestIsActive` read both.
- A merged pull request is never closed. On a specification, the applied
  review is the record of who approved which result (a breakdown's reviewers,
  for example); on a page, the merged pull request is history. Each table
  refuses it in its product's words.

## Statuses that follow from something else

`statusColumns` in the same file lists every other status or state column of
the database and names what decides how it moves:

- **consequence**: written only as the result of another command or fact. An
  approval becomes stale because a revision changed, never because someone
  set it. Look for the rule in the command named as its owner.
- **job**: background work that one module claims and settles under a lease
  (Intelligence runs, notification email, data exports, organization
  deletion, Litto runs). The claim is one conditional
  update and every later write is fenced by the lease or attempt, so a crashed
  worker cannot overwrite a newer one. Keep all writes of a job's status in
  its module.
- **toggle**: two states with both directions always allowed (a discussion is
  open or resolved).
- **free**: a label people set to any value. Workflow statuses and milestone
  statuses are free on purpose: transition rules would make Lictory a
  workflow builder.
- **external**: written by a library; Lictory only reads it.

`state-machines.test.ts` reads the schema and fails when a column named
`status` or `state` (an enum ending in `_status` or `_state`, or a text
column) is missing from the list, or when a declared machine and its enum
disagree. A new status therefore does not ship until someone decides how it
moves.

## State that is computed, never stored

Several things read like a status but are computed from facts, and have one
function that computes them. Call it; do not rebuild it from the fields.

- Where a work item stands (proposal, refinement, review, ready, committed,
  underway, completed, canceled): `lifecycleStage`, `readyForSelection`,
  `isAmended` and `refinementQueueStage` in `packages/core/src/lib/lifecycle.ts`
  (see [lifecycle](lifecycle.md)).
- Readiness: the checks in `packages/core/src/contracts/readiness.ts`.
- What stands between a pull request and its merge: `mergeBlockers`
  (`contracts/merge-readiness.ts`) for specifications, `evaluatePullRequest`
  (`spaces/history-state.ts`) for pages, whose result is projected as
  `mergeability`.
- Whether a page review still counts: `currentReview` (neither withdrawn nor
  stale).

## State of the interface

A component whose own progress has three or more states (saving, saved,
failed; a multi-step form) keeps it in one value that names the state, not in
several booleans that can contradict each other. `SaveState` in
`apps/platform/src/components/spaces/editor/session.ts` and the connection
states in `apps/platform/src/data/connection.ts` are the pattern.

## Changing a machine

1. Change the table. A new state needs a meaning; a new step needs its
   refusal sentence.
2. Call `requireStep` in the command that performs the step, before any write.
3. Use `allows` where the browser offers the step and `rule` in the command's
   description.
4. Consider the inverse step (resolve and reopen, mark ready and mark draft).
   A state nothing leaves should be final on purpose.
5. A new enum value is a schema change: follow
   [database migrations](../operations/migrations.md).
6. Redraw the charts below with `bun scripts/state-charts.ts`. `bun run check`
   fails while they disagree with the table.

## Charts

<!-- BEGIN state-charts: generated by `bun scripts/state-charts.ts` from packages/core/src/contracts/state-machines.ts. Do not edit by hand: `bun run check` fails when the charts are out of date. -->

Arrows are the steps that change the state; `(automatic)` marks a step the server takes and nobody can ask for. `[*]` follows a state no step leaves.

### approval request (`agentApproval`)

```mermaid
stateDiagram-v2
  pending --> approved: answer
  pending --> denied: answer
  pending --> answered: answer
  pending --> expired: expire (automatic)
  approved --> pending: reopen (automatic)
  denied --> pending: reopen (automatic)
  answered --> pending: reopen (automatic)
  expired --> [*]
```

### event subscription (`agentEventSubscription`)

```mermaid
stateDiagram-v2
  active --> paused: pause, renew (automatic)
  suspended --> paused: pause, renew (automatic)
  paused --> active: resume, renew (automatic)
  suspended --> active: resume, renew (automatic)
  active --> suspended: suspend (automatic)
  active --> expired: expire (automatic)
  paused --> expired: expire (automatic)
  suspended --> expired: expire (automatic)
  expired --> active: renew (automatic)
  expired --> paused: renew (automatic)
```

### agent session (`agentSession`)

```mermaid
stateDiagram-v2
  queued --> assigned: assign (automatic), readopt (automatic)
  assigned --> running: start (automatic)
  running --> waiting: wait (automatic)
  waiting --> running: resume (automatic), readopt (automatic)
  assigned --> completed: finish (automatic)
  running --> completed: finish (automatic)
  waiting --> completed: finish (automatic)
  assigned --> failed: finish (automatic), requeue (automatic), overrun (automatic)
  running --> failed: finish (automatic), requeue (automatic), overrun (automatic)
  waiting --> failed: finish (automatic), requeue (automatic)
  assigned --> queued: requeue (automatic)
  running --> queued: requeue (automatic)
  waiting --> queued: requeue (automatic)
  waiting --> assigned: readopt (automatic)
  queued --> running: readopt (automatic)
  queued --> waiting: readopt (automatic)
  queued --> canceled: cancel
  assigned --> canceled: cancel
  running --> canceled: cancel
  waiting --> canceled: cancel
  failed --> queued: retry
  canceled --> queued: retry
  completed --> queued: publish
```

Steps that keep the state: `sendMessage`, `interruptMember`, `interrupt`, `answerApproval`, `continue`.

### claim (`claim`)

```mermaid
stateDiagram-v2
  starting --> active: activate (automatic)
  active --> waiting: ask
  waiting --> active: resume (automatic)
  starting --> released: release, expire (automatic)
  active --> released: release, expire (automatic)
  waiting --> released: release
  starting --> completed: complete (automatic)
  active --> completed: complete (automatic)
  waiting --> completed: complete (automatic)
  released --> [*]
  completed --> [*]
```

Steps that keep the state: `renew`, `report`.

### code pull request (`codePullRequest`)

```mermaid
stateDiagram-v2
  open --> merged: merge
  open --> closed: close
  closed --> open: reopen
  merged --> [*]
```

Steps that keep the state: `comment`, `requestReview`, `review`.

### code host write (`codeWrite`)

```mermaid
stateDiagram-v2
  queued --> sending: send (automatic)
  sending --> succeeded: settle (automatic)
  sending --> failed: settle (automatic)
  sending --> queued: settle (automatic)
  failed --> queued: retry
  queued --> canceled: cancel
  failed --> canceled: cancel
  succeeded --> [*]
  canceled --> [*]
```

### iteration (`iteration`)

```mermaid
stateDiagram-v2
  planned --> active: start
  active --> completed: complete
  completed --> [*]
```

Steps that keep the state: `plan`.

### machine (`machine`)

```mermaid
stateDiagram-v2
  active --> draining: drain
  draining --> active: resume
  quarantined --> active: resume
  active --> quarantined: quarantine
  draining --> quarantined: quarantine
```

### page pull request (`pagePullRequest`)

```mermaid
stateDiagram-v2
  open --> draft: markDraft
  draft --> open: markReady
  open --> merged: merge
  draft --> closed: close
  open --> closed: close
  merged --> [*]
  closed --> [*]
```

Steps that keep the state: `edit`, `requestReview`, `discuss`, `review`. Read from another column: `closed`.

### specification (`refinement`)

```mermaid
stateDiagram-v2
  refinement --> draft: move
  in_review --> draft: move
  draft --> refinement: move
  in_review --> refinement: move
  draft --> in_review: move, reviewRequested (automatic)
  refinement --> in_review: move, reviewRequested (automatic)
  draft --> ready: becomeReady (automatic)
  refinement --> ready: becomeReady (automatic)
  in_review --> ready: becomeReady (automatic)
  ready --> in_review: loseReadiness (automatic)
```

### responsibility (`responsibility`)

```mermaid
stateDiagram-v2
  active --> paused: pause
  paused --> active: resume
  active --> archived: archive
  paused --> archived: archive
  archived --> paused: restore
```

Steps that keep the state: `edit`, `run`. Read from another column: `archived`.

### review (`review`)

```mermaid
stateDiagram-v2
  requested --> completed: approve
  in_progress --> completed: approve
  changes_requested --> completed: approve
  requested --> changes_requested: requestChanges
  in_progress --> changes_requested: requestChanges
  completed --> changes_requested: requestChanges
  in_progress --> requested: revoke
  changes_requested --> requested: revoke
  completed --> requested: revoke
  requested --> cancelled: cancel
  in_progress --> cancelled: cancel
  changes_requested --> cancelled: cancel
  completed --> cancelled: cancel
  cancelled --> [*]
```

### pull request (`specificationPullRequest`)

```mermaid
stateDiagram-v2
  open --> draft: markDraft
  draft --> open: markReady
  open --> merged: merge
  draft --> closed: close
  open --> closed: close
  merged --> [*]
  closed --> [*]
```

Steps that keep the state: `requestReview`, `requestAction`, `discuss`, `review`. Read from another column: `closed`.

### suggestion (`suggestion`)

```mermaid
stateDiagram-v2
  open --> draft: returnToDraft
  closed --> draft: returnToDraft
  draft --> open: openForReview
  closed --> open: openForReview
  draft --> closed: close
  open --> closed: close
  open --> merged: merge
  merged --> [*]
```

Steps that keep the state: `update`, `setReviewer`, `discuss`, `review`.

<!-- END state-charts -->
