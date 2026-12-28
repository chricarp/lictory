# Workspace synchronization and review invariants

The authenticated workspace uses Better Auth, the existing Drizzle domain tables,
and Markdown revisions. The application runs without external delivery
integrations; Lictory Intelligence runs follow the same lock and change-log rules (see [Lictory Intelligence](ai.md)).

## Work items

Every kind of work is one entity, `workItem`. It belongs to exactly one
**project** (key and per-project `number`, rendered `KEY-number`; numbers are
allocated under the organization lock, plus its workflow and delivery
configuration) and at most one of its **teams**. Moving an item between teams
never changes its identifier, status or iteration. Its
`typeId` points into the organization's type registry (see
[delivery.md](delivery.md)); hierarchy follows type levels, so a parent's level is
strictly above its child's (Epic 3 > Story 2 > Task/Bug 1 > Subtask 0), and the
server rejects any other parent or type change. Labels and milestones are
project-scoped and archivable. Sibling order under a parent is a sparse integer
`position` (`reorderWorkItem`); backlog and board order is a fractional `rank`
(`rankWorkItem` places between two neighbours and rewrites one row).

Two orthogonal states exist:

- `statusId` is the delivery status from the project's workflow. Any transition
  is allowed; each status has a fixed category (`backlog`, `unstarted`,
  `started`, `done`, `canceled`) that gives it meaning everywhere.
- `refinementState` (`draft`, `refinement`, `in_review`, `ready`) exists only on
  items whose type has a specification, and is `null` otherwise. `ready` is
  evidence-gated and never set by hand: the server promotes an item to `ready`
  when every readiness check passes and drops it back to `in_review` when
  readiness is lost. Requesting a review moves `draft`/`refinement` to
  `in_review`.

A project's readiness policy (`off`, `warn`, `block`) decides whether a spec-backed
item may move into a `started` status before it is ready. `block` rejects the
command with the failing checks; `warn` allows it and records
`startedBeforeReady` in the activity. Types without a specification are never
gated and have no readiness checks, reviews or suggestions. They can still have
non-blocking discussions, including file and image references. Their description
is stored as revisions, so history survives a type change.

Property changes (status, refinement moves before ready, type, team, iteration,
estimate, priority, owner, parent, labels, milestone) are non-material: they
create no revision and never stale approvals. A child created under a
spec-backed parent records the parent's current revision in `sourceRevisionId`,
so clients can show work derived from an older revision.

Every work item summary carries derived review, thread, suggestion, readiness and
child counts (`childDoneCount`, `childReadyCount`, `childEstimate`) so lists,
boards, Inbox and "Needs my review" work from the organization store without
loading histories. Activity is structured (`action` + `detail`); status changes
record the status names at the time, so renaming or archiving a status never
rewrites history.

## Server authority and authorization

`applyMutation` in `packages/core/src/domain/service.ts` is the domain
mutation boundary; browsers reach it through Zero's mutate endpoint and every
other surface through the shared capability layer (see
[capabilities.md](capabilities.md)). Route handlers obtain
the user from Better Auth, validate Zod protocol input, and require same-origin
cookie-authenticated writes. Every command checks current Better Auth organization
membership inside its transaction. A members-only project exists only for its members, whatever their role
([project access](project-access.md)): the synced queries apply the rule
themselves, and rows several projects share are split by `entity_scope`.

Three access concepts exist and must not be conflated (see
[organizations, projects and teams](organization-model.md)). **Application
roles** are fixed: Better Auth `member.role` owner/admin is `ADMIN` and
everything else is `MEMBER`. Administrators create and archive projects, invite
people, change application roles (through Better Auth `updateMemberRole`; the
last administrator cannot be demoted in the UI) and administer every project they can read.
**Project roles** (`project_member`: admin or member) decide who configures a
project. **Disciplines** (`discipline`, `discipline_member`, per project) carry
four work item capabilities: `editSpecifications` (create spec-backed items,
save revisions, rename, close others' suggestions, merge suggestions once
assigned as reviewer), `changeProperties` (status, priority, owner, epic,
labels, milestones, ordering, archive, iteration planning, and plain work
items), `requestReviews` (request/cancel) and `review` (the discipline or one
of its members can be assigned a review). A person's capabilities in a project are the union
over the active disciplines they hold there; the server recomputes this from
the database inside every mutation and rejects with a message naming the
missing capability. Neither application nor project roles grant work item
capabilities. Discussion and suggestions need only to read the project.
Only an assigned user, or a current member of an assigned discipline, can decide
a review; holding a discipline never grants approval by itself.

Suggestion reviewers are individuals chosen by the suggestion's author and must
hold one active discipline of the item's project that grants **both**
`editSpecifications` and `review` (`canReviewSuggestions`); the author cannot
review their own suggestion. While nobody is asked, an eligible person may ask
themselves (and only themselves), so a suggestion never waits on its author to
choose; once someone is asked, only the author changes who.

Every project is seeded with Product (all capabilities), Engineering (requests,
reviews and changes properties) and QA (requests, reviews and changes
properties, so it can file bugs) by `createProject`,
and its creator becomes a project administrator in Product
(`packages/core/src/domain/projects.ts`). Disciplines archive rather than delete: an
archived discipline grants nothing and cannot be requested, keeps its name on
historical assignments, releases its name for reuse, and can be restored.
Project configuration commands (`updateProject`, `setProjectMember`,
disciplines, teams, workflow, enabled types, iterations) run through the same
locked transaction and receipt path, are recorded in `configuration_audit`, and
emit only the entities they move; configuration lives in the directory.

Organization creation, naming, invitations and acceptance remain Better Auth
operations. Settings create shareable invitation links; automated invitation email
is not configured. The sync directory is a small, fresh projection of Better Auth
organizations/members (with application role) and domain projects, project
members and disciplines, returned
on every sync response. This also discovers membership and directory changes made
through Better Auth; a client that changes an application role calls `sync()`.

A person who leaves a members-only project loses its rows with the next change
of the synced queries, and the app clears what the browser kept of it
(`apps/platform/src/data/forget.ts`). A denied sync clears all persisted caches and pending commands
for that user/organization and tells other tabs to synchronize. Offline browsers
cannot discover revocation until they reconnect. Caches are partitioned by user,
organization and scope; a different signed-in user never reads the previous user's
partition. Browser storage is not a substitute for server authorization.

## Projections and atomicity

Browsers read **projections**, never domain tables. `sync_entity` holds one row
per synchronized entity (`key` = `{type}:{id}`) with its organization, project,
optional work item and the versioned protocol projection as `data`. Zero
replicates `sync_entity` and the `member` columns used for authorization
(publication `lictory_zero`) to zero-cache; synced queries return only rows of
organizations the user is a member of, so deleting a membership removes them
from open subscriptions. Secrets, credentials and raw domain rows never reach a
projection.

Every domain writer maintains the projections **in the same transaction** as
its domain writes, after taking the organization advisory lock
(`pg_advisory_xact_lock(hashtextextended(organizationId, 0))`):

- `applyMutation(tx, actor, mutation, effects)` (`packages/core/src/domain/service.ts`)
  is the command boundary. It runs inside the caller's transaction: its own in
  `executeMutation` (capabilities, MCP, the embedded agent), Zero's in the
  mutate endpoint, where Zero's client bookkeeping commits with it. It locks,
  checks Better Auth membership, checks the idempotency receipt, applies the
  command, diffs before/after snapshots of the touched scope into projection
  upserts and deletes, writes rows of other scopes explicitly (a parent's
  readiness, runs owned by other items, readiness moved by configuration,
  activity of moved items), refreshes the directory and records the receipt.
  [What a command snapshots](#what-a-command-snapshots) says how much of a
  project that scope is.
- `advanceSchedules`, the Lictory Intelligence runner, branding, profile
  photos, handles, `seedOrganization` and the Better Auth hooks write
  projections the same way.

The live draft writer is the one writer outside this list, for the live
drafts of [Lictory Spaces](spaces.md#draft-writes-a-narrow-exception-to-the-domain-write-rule)
and of [specifications](specification-drafts.md#writes-tables-and-projections)
alike: it persists only draft updates and the draft's stored sequence, which
no projection reads, under the organization lock in shared mode, re-checking
each author's session, membership and right to write the line in the same
transaction. Whether a draft holds unsaved changes is projected by separate,
exclusively locked transactions and by the commands that seal or replace it.

The conversation writer of [Lictory Channels](channels.md#write-path) is the
other: messages, reactions, read cursors and thread participation are written
under the organization lock in shared mode plus a per-channel lock, with
membership and channel access checked in the transaction. Its tables are in
the `lictory_zero` publication themselves and the Channels queries authorize
them through channel access; no `sync_entity` row exists for them.

Lictory Spaces keep their projections in a separate table, `space_entity`,
with the effective access rows `space_reader`; both are in the `lictory_zero`
publication. The `spaces`, `page` and `mySpaceAccess` queries authorize
through the current user's `space_reader` rows and organization membership,
and `organization` and `workItem` never return space data (see
[the Spaces implementation](spaces.md#projections-and-zero)).
`rebuildProjections` reconciles them too.

A failed projection write rolls back the domain change (covered by tests that
force `sync_entity` failures). Host side effects (analytics) run only after
commit. Never write domain rows that a projection depends on without writing
the projection in the same transaction.

The directory (`directory:{organizationId}`) carries the organization's
members (name, email, photo, handle, application role), former members (name
only, see [account deletion](./account-deletion.md#former-members)), projects, project
members, disciplines, teams, types, statuses, iterations, the instance's AI
model and
each project's current
readiness checks. `organizationProfile:{organizationId}` carries name, slug,
logos and brand color. `refreshDirectoryProjection` rewrites them only when they differ; it
runs at the end of every mutation and after every Better Auth organization,
member, invitation and user change (Better Auth commits its own writes, so its
hooks refresh right after, each under the organization lock).

Idempotency: `sync_mutation` keeps a receipt (id, actor, SHA-256 fingerprint of
the command) for every applied mutation, whichever surface sent it. A replay
returns `replayed: true` and writes nothing; reusing an id for a different
command is a conflict. Zero additionally deduplicates its own client mutation
ids.

`rebuildProjections(db, organizationId)` recomputes every row from the domain
(organization scope, each work item's history, directory, profile) and
reconciles `sync_entity` under the lock. It is the operator recovery tool
(`bun scripts/rebuild-projections.ts [organizationId ...]`) and the invariant
the test suites check after their workflows: stored projections equal a
rebuild.

## What a command snapshots

What has to stay true is the result: after a command, the stored projections
equal a rebuild. How much is read to get there depends on what the command can
change, so that a command costs what it touches, not the size of its project.

- An item command (properties, rank, relations, archive, specification,
  discussions, suggestions, reviews, branches and their pull requests,
  Lictory Intelligence reviews and actions) reads
  its item's history and the summaries of the items it can move: the item, its
  parent before and after the command, and what the command reaches beyond
  them (the descendants an archive takes along, siblings whose positions are
  renumbered). This is enough because a summary and a readiness result are
  computed from an item's own rows and its children's: a change to an item
  moves its own entities and its parent's, never another item's. Labels,
  milestones and relations are read by the commands that write or check them;
  a relation is read with the project of the item it leaves, which may be
  another project than the command's. The project's live claims are compared
  in full: a command on one item can move the claim on another (resolving an
  agent's question on a parent resumes the claim on its child), and live
  claims are few.
- A label or milestone command reads the project's labels or milestones.
- Merging a pull request that accepts a breakdown also reads the children it
  creates, moves and archives and the parents they move under, before they
  change. A child with active children cannot be archived, so nothing further
  down moves.
- Creating a project compares the whole project, as project configuration
  commands do. Those that write no input of an item's projections (creating
  a status, renaming or recoloring one, creating and editing teams and
  iterations) compare the project row alone: items carry status, team and
  iteration ids, and the directory carries what the ids name.

The directory is compared with its stored row after every mutation. Commands
that write none of its inputs (item, Spaces, knowledge and Channels commands)
compare the directory they read at the start of the transaction; the others
read it again.

The snapshot after a command is read through the reads made before it
(`packages/core/src/domain/scope-reads.ts`). A read is answered from memory
when it is the same read (name and parameters) and PostgreSQL's
transaction-local write counters (`pg_stat_get_xact_tuples_*`) show no write
to any table it reads since the first snapshot, whatever wrote it; everything
else is read again. Each read names every table it reads, joins and
subqueries included: a read that names too few hands back a stale value, which
the audited suite below catches. Without the counters (`track_counts` off)
every read runs again.

The reads of a snapshot and of the command preamble (membership, receipt,
directory) are compiled once per process and sent together as one statement
(`packages/core/src/db/compiled-reads.ts`), each read's rows aggregated as
JSON and mapped back as Drizzle maps them. A snapshot of a few items is one
statement, plus one for what depends on the rows it read (baselines, pinned
readiness checks, open pull requests' commit graph, discussion messages).

A writer outside the command boundary that changes one item's own rows (the
Lictory Intelligence runner) takes the same pair of snapshots, over the item
and its parent, through `scopeChanges`. Readiness checks that follow a change
to some items judge those items and their parents only. `advanceSchedules`
reads nothing before it runs: nearly every run changes nothing, and when one
does, the stored projections stand in for the state before.

A command that must look at an item outside its snapshot (an ancestor further
up, a rank neighbour) reads it with a query of its own. When you add a command
or let one change more than its item and parent, widen what it snapshots
first: an entity that changes outside the snapshot is a projection that
silently drifts. Three things guard this. `projection-scope.test.ts` runs the
commands that reach past their item and checks the invariant after each. The
suites check it after their workflows. And `LICTORY_AUDIT_PROJECTIONS=1 bun run
test:domain` checks it at the end of every transaction in which the suites
apply a mutation, so a drifting command fails where it runs; run it when you
change how commands maintain projections
([its runbook entry](../operations/development.md#tests) says what fails under
it by design).

`scripts/benchmark-write-path.ts` reports what commands cost as a project
grows, and `packages/core/src/benchmarks/write-path.test.ts` holds the
statements and rows of each to a budget.

## Projection scopes

Organization-level rows (`work_item_id` NULL) are what lists, boards and the
Inbox read: projects, every work item summary (with derived review, thread,
suggestion, readiness and child counts), labels, milestones, relations,
external links, the directory and the profile. A work item's history
(revisions, branches, commits, pull requests and their reviews, reviews,
assignments, threads, messages, suggestions, approvals, readiness, Lictory
Intelligence runs, activity) belongs to that item and is loaded when it is
opened. Rows are routed by `projectionRow` (`packages/core/src/contracts/projection.ts`),
shared by server writers and client predictions so an optimistic row and the
authoritative row that replaces it share key and scope.

Iteration reports, the Definition of Ready history and impact preview, member
and Epic search are read on demand through capabilities; they are not
projected.

Agents (MCP and the embedded agent) read a scope through `readWorkspace`: the
stored projections of that scope, after membership, access and the item are
checked against the domain tables in the same read-only transaction. They see
the rows browsers synchronize, with one indexed query instead of recomputing
the scope; `workspace-read.test.ts` holds them equal to a recomputed snapshot,
in its order wherever it has one (revisions newest first).

The agent tools agents call most read narrower still (`domain/agent-reads.ts`):
`getWorkspace`, `getWorkItem`, `listWorkItems`, `listLabels`,
`listMilestones` and `getInsights` read, in one statement each, the stored
directory and only the rows their answer is made of (an item with its
history, children and relations; a page of items, filtered and ranked in SQL
on the domain table). Every statement names the organization, and the
membership the capability registry checked for the call stands in for a
second check. `benchmarks/read-path.test.ts` holds each to what the previous
implementation answered and to a statement budget that does not grow with
the project.

Automatic cycles are advanced by `advanceSchedules` in the worker.

## Background work

Work that must not run inside a request (Lictory Intelligence runs,
notification fan-out and email, organization data exports) is queued durably
by rows written in the domain transaction (`ai_run` queued,
`notification_event`, `organization_export` queued; the fan-out in turn
queues `notification_email` pending) plus
`pg_notify('lictory_work', 'ai' | 'notification' | 'email' | 'export')` in the
same transaction, delivered on commit. The worker listens, and a planner
finds what a lost signal or the clock alone made due, so a lost signal only
delays work. The API never runs background loops. The jobs are library functions in `packages/core/src/jobs`.

The worker (`apps/worker`) runs one loop per job (AI runs, notification
fan-out and email, exports, code hosts, Slack, agent events, the factory
dispatcher, automatic cycles and the rest). An idle worker does not poll its
queues on a clock. One statement, the planner (`jobs/due.ts`), answers when
each job's work is next due: now for queued rows, the retry time, the moment
a lease expires, a schedule's next slot, the end of the active cycle. Each
job sleeps until then or until its signal. The planner runs a moment after
other jobs' runs (at most once a second) and every 30 seconds, so work
nothing signals, or whose signal was lost, starts within about 30 seconds. A
run the planner started that finds nothing (the plan was early) makes that
job wait its interval (5 seconds to 5 minutes) before the planner may start
it again, so a wrong plan never makes a job spin. Each job also runs every 15
minutes whatever the planner says, the bound for work the planner cannot
see. While the planner fails, every job polls at its interval as before; a
planner statement that does not answer within 5 seconds (a migration holds a
lock on a table it reads) is cancelled and counts as a failure. Jobs that
claim by the worker's clock are planned on it when it differs from the
database's by a second or more. Each loop has at most one run in flight, re-runs at once
while a job reports a full batch, coalesces bursts of signals into one extra
run, and backs off after a failure without affecting the other loops. The
LISTEN connection is its own session (`DATABASE_URL_UNPOOLED`), shared by
every channel the process follows; whenever it is re-established every job
runs once, because signals sent meanwhile are lost.

Nothing the worker holds is needed for recovery. Claimed work carries a lease
in its row (AI run `started_at`, `organization_export.lease_until`,
`notification_email.lease_until`) and outcomes are fenced on it, so several
workers may run, and a worker may be killed at any point: the work is resumed
by whichever worker finds the lease expired, and a stale worker's late result
is discarded. Notification fan-out needs no lease: it calls nothing external,
so an event is claimed, fanned out and deleted in one transaction
([notifications](notifications.md#queue)). On SIGTERM the worker stops scheduling, lets runs in flight
finish (`WORKER_SHUTDOWN_TIMEOUT_MS`, 25 seconds), cancels model calls five
seconds before that and hands interrupted work back, then flushes analytics
and exits; anything still running is recovered by its lease.

## Browser store and mutation lifecycle

The SPA (`apps/platform`) reads and writes through Rocicorp Zero. One Zero
client exists per signed-in user (`userID`, storage key `lictory`), so local
IndexedDB data is partitioned by user: switching accounts creates a new client
and never reads another person's data, and signing out closes the client and
deletes that user's local databases, unsent text and branch drafts. The client
context only names the user; the query and mutate endpoints rebuild it from the
verified Better Auth session forwarded by zero-cache, so browser input is never
authorization evidence.

`WorkspaceProvider` subscribes to the server-defined queries in
`packages/zero/src/queries.ts`: `memberships` (my organizations and their
profiles), `organization` (organization-level projections and the directory)
and `workItem` (one item's history, loaded when it is opened; recently opened
items stay subscribed). React reads normalized `{type}:{id}` entities as
before; components issue typed domain commands through `mutate`, which calls
the single Zero mutator `workspace.apply` with the existing protocol mutation.

The mutator's client run predicts changes with the shared optimistic reducers
(`packages/core/src/contracts/optimistic.ts`): item and project creation,
property updates, ranking, relations, archive, threads, replies, thread state,
review requests and cancellations. In Lictory Spaces only the page tree's
structure is predicted (creating, moving and archiving pages, on
`space_entity`); creating a space and every access change wait for the server. Everything else predicts nothing and waits
for the server: revisions, restores, branch commits, pull requests, every
suggestion command, review decisions, merges, readiness sign-offs,
configuration and [knowledge links](knowledge-links.md) (their page's access
is checked by the server). A local prediction is never shown as a confirmed human decision.
Zero rebases predictions onto authoritative rows as they replicate and removes
the prediction of a rejected mutation. The frontend still checks a known
blocking readiness policy before sending a status change; the server remains
authoritative when local state is stale.

Pending mutations are Zero's: they persist in IndexedDB, survive reloads,
replay in order on reconnect, are shared by the tabs of a client group and are
deduplicated by Zero's client mutation ids (and by the domain receipt for the
protocol mutation id). Writes are queued while Zero is connecting; after ten
minutes without the server (`disconnectTimeoutMs`) Zero refuses writes and the
workspace becomes read-only until it reconnects, so nothing is silently
dropped. Callers that need the outcome (`mutateConfirmed`) await the server
result and receive `MutationRejected` with the domain error details. Other
rejections show one "Change not applied" toast per mutation id; reloading never
replays old feedback.

Text people composed (titles, descriptions, specifications, comments,
suggestions, commit and pull request messages) is copied to a per-user,
per-organization recovery store in local storage before sending and removed
when the server accepts the command. A rejected command keeps its text, which
the synchronization popover offers to copy or discard; after a reload, entries
whose effect is already synchronized are dropped. Specification text being
edited lives in the line's shared [live draft](specification-drafts.md) on the
server; what the collaboration service has not stored yet stays in the open
tab and, when the editor closes, in the person's recovery store. A person's
breakdown edits and commit message on a branch remain personal and are stored
under `lictory:branch-draft:{user}:{organization}:{item}:{branch}`. Unsaved
editor keystrokes are not an offline document system, and there is no service
worker for a completely offline cold start.

Searchable member and Epic selectors, iteration reports and the Definition of
Ready history are membership-checked capability reads with server-side
filtering and pagination; selecting a value still goes through the normal
mutation boundary.

## Realtime

Data reaches browsers through Zero. `/api/events?organizationId=` is a small
server-sent event stream for ephemeral signals only: presence
(`lictory_presence`, posted by viewing tabs to `/api/presence`, never stored)
and "your inbox changed" (`lictory_notification`, carrying only recipient ids).
PostgreSQL `NOTIFY` delivers both after commit and a process-wide `LISTEN`
connection fans them out. Streams are membership-checked, send keep-alive
comments and end after four minutes so reconnection revalidates the session.
Correctness never depends on the stream.

## Revisions, reviews and conflicts

Every material title/content change on **main** inserts an immutable revision.
Direct editing requires `editSpecifications` and is available until readiness
first passes. At that point `mainProtected` is latched: reopening a discussion,
revoking approval, restoring an old revision, or changing delivery properties
never re-enables direct writes. Subsequent changes use reviewed pull requests.
An explicit restore requires `editSpecifications`, the exact current revision,
and an earlier revision from the same item; it copies title/content into a new
revision, stales approvals and retains every historical snapshot and activity.
It does not restore delivery status, ownership or iteration properties.

In the browser, main is edited in its shared live draft and "Save revision"
seals the stored cut through the same revision path
(`commitSpecificationDraft`, see [live drafts](specification-drafts.md#sealing)):
the same capability, protection, outdated approvals and re-requested reviews.
`updateSpecification` remains the direct path for agents and the API; a
revision saved that way starts a new epoch of an open draft.

## Branches and pull requests

Branches belong to one specification-backed work item. They version its title,
Markdown content (including acceptance criteria) and additive proposed child
items, while delivery properties stay shared. Proposed children participate in
the reviewed result and become shared work atomically on merge into main; see
[the lifecycle model](lifecycle.md#specification-agreement-and-delivery-preparation).
`main` is the default target and represents the canonical specification;
branches can also start from and target other branches. Anyone with organization
membership can create a branch, but only its author and explicitly invited
collaborators can commit. Only its author manages collaborators. All branches and
PRs share the work item's access boundary. A branch's title and content are
edited in its shared [live draft](specification-drafts.md) by its author and
collaborators; a commit seals the draft's stored cut, so it never needs a
merge with the branch head (the API's `commitBranch`, below, still does). The
breakdown edits a person has not committed are personal and stored in their
browser under user/organization/item/branch identity.

A commit is an immutable snapshot with parent commit IDs, author and message.
A branch is a movable pointer. The first branch operation imports the item's
existing revision chain into the commit graph under the organization lock.
Subsequent main revisions advance main's pointer in that same transaction.
Branch commits never create main revisions or change main's readiness.

A commit includes the editor's base commit. The server combines independent
changes against that base and the current branch head. Overlapping line edits or
competing title edits require explicit resolution. The resolver shows base,
local and current content, supports choosing either side per conflict, keeping
both or editing manually, and allows discarding or replacing the complete draft.
An explicit resolution names the exact current head; a later commit rejects that
resolution rather than overwriting intervening work. Diff memory is bounded;
large ambiguous rewrites require manual resolution.

PRs have `draft`, `open` and `merged` states. Source commits continue updating an
open PR. PR review requests name an active reviewing discipline of the item's
project, optionally one person in it. Existing main review responsibilities are
copied when the PR is created. Decisions record a SHA-256 fingerprint of the
**complete resulting title and content**, plus the inspected branch heads in
activity. Contributors cannot approve their own source changes. Any source or
target change that alters the merge result makes its approvals stale; unchanged
resulting content retains its evidence. Review requests and stale approvals
appear in notifications and the attention inbox.

A merge requires every required PR review to approve the current result, at least
one required review, no current changes-requested decision, no open blocking PR
threads, and no unresolved merge conflicts. The request includes both inspected
heads; the server rechecks them under the organization transaction lock. Merging
into main requires `editSpecifications`; merging into another branch requires
being its collaborator. PR conflicts are resolved by committing a merge of the
target into the source branch, then reviewing the new result. PR discussions bind
to immutable commits and retain their original context as branches advance.

Merging into main creates a revision and installs the valid PR approvals as
reviews of that exact revision. It supersedes carried pending reviews of the same
responsibilities, avoiding a second approval ceremony. Main's other readiness
checks still apply, including existing blocking discussions and child readiness.
Merging into another branch changes only that branch's pointer.

A merge that changes only the proposed breakdown leaves the title and content
unchanged. The new revision still exists (it records the accepted children), but
review decisions on the unchanged text carry to it: each granted approval of the
previous revision ends with the reason "Carried to revision N: specification
text unchanged" and an identical approval by the same reviewer is recorded on
the new revision, and a changes-requested review stays changes-requested. The
breakdown itself is evidenced by the PR's required approvals, which supersede a
carried approval of the same responsibility. Carried approvals are not
invalidations: they notify nobody and are not counted as `approvals_invalidated`.
Any change to title or content stales every approval as before.

After a successful merge into main, Lictory automatically deletes the source
branch in the same transaction and records a `branch_deleted` activity with
`automatic: true` and the merged PR's ID. Activity identifies Lictory as the
automatic actor while retaining the merge initiator for auditability. Commits,
the merged PR, its discussions, and approvals remain available. A source branch
still referenced by another draft or open PR is retained so that review can
continue; merges into other branches do not trigger automatic deletion.

PRs and non-main branches can be deleted by their author or a specification
editor. A branch referenced by an active PR must have those PRs deleted first.
Deletion emits atomic synchronization tombstones for its visible entities,
including PR review/discussion projections. Commits, decisions in activity,
merged main revisions and approvals remain durable. Main cannot be deleted.
There are no close/reopen or archive/restore branch/PR actions.

Suggestions are the short path for a small text change: someone selects a
passage, writes its replacement (the browser applies it to main's Markdown
only when the passage is plain text inside one text node,
`replaceQuote` in `editor/markdown-text.ts`; anything else opens a branch),
and asks one eligible reviewer to accept it. Accepting is the assigned
reviewer's approval followed by `mergeSuggestion`, which creates the next
revision like an edit (approvals stale, reviews re-requested) and is refused
while main is protected: a ready specification changes only through a PR. On
a protected main the browser's same "Suggest a change" composer sends the
change for review instead, with the ordinary commands (`createBranch`,
`commitBranch` of exactly that replacement, `createPullRequest` into main), so
one action keeps one meaning for the person and the protection holds.
Suggestions made through MCP appear beside the text the same way. Larger
changes use branches and PRs. Internal
list fields `openSuggestions` and `suggestionReviewerIds` include active PRs so
existing filters continue working. Protocol version **9** adds commit, branch,
PR and PR-review projections. All new commands preserve the shared organization
lock and atomic domain/change-log/activity/receipt boundary. Branch editor actions
wait for server confirmation before navigating or clearing their saved draft;
definitive rejected commands can be replaced by a corrected draft, while
transport failures retain their idempotency ID in synchronization.

Reviews are requested from a reviewing discipline of the item's project,
optionally naming one of its members; the discipline's name is the review
responsibility. Approvals belong to a
review/revision and an assigned reviewer. A material revision
ends granted approvals as stale with an actor, timestamp, and reason, and
**re-requests every active review on the new revision with the same assignments**;
the old review rows remain historical. An old completed review cannot satisfy
readiness. Which checks readiness requires is project configuration, versioned
like specifications (see [Definition of Ready](delivery.md#definition-of-ready)).
Lictory's defaults are: specification written; no open blocking threads; at
least one required review requested; every required responsibility approved on
the current revision; and, for items with spec-backed children, every child
ready. Readiness is
computed server-side; the status is only a workflow summary. Threads may quote the
text they discuss; the quote (with its heading and, when the words repeat, which
copy) is interpreted against the thread's revision and the UI reports when it no
longer appears ([reviewing a specification](lifecycle.md#reviewing-a-specification)). Resolving/reopening threads never
deletes messages; durable activity records retain these actions.

## Verification and deferred work

Domain tests (`bun run test:domain`) run real PostgreSQL transactions in disposable
databases, including Zero's own `handleMutateRequest` with the server
mutators, forced projection failures and the projection rebuild invariant.
`bun run test:e2e` builds every application, migrates a disposable database
and starts the API, worker, zero-cache, the marketing server, the static
documentation and a local stand-in for the production edge proxy, then runs
the browser workflows for all three sites. It does not touch the development database.

Server logs contain metadata only, never specification or comment content.
Normal UI errors retain actionable text.

List filters, sort and grouping live in the URL (`?status=…&label=…&sort=…`),
and a [saved view](saved-views.md) is a name for one such query;
`/{org}/items/KEY-n` resolves any identifier to its project route. The Inbox
renders in pages of 50. Organization-level SSO setup (company sign-in is
configured per installation, see [single sign-on](../operations/sso.md)), billing, custom fields,
comments on items without a specification, advanced policy
configuration, SCIM, service-worker offline
launch, and server-side pagination of organization-wide summaries
and large histories are intentionally not implemented. No production UI pretends
these deferred capabilities exist.

## Initial workspace setup

Guided onboarding carries explicit project configuration and accepted/deferred
setup decisions on the first `createProject` command. Its project, seeded
workflow and disciplines, optional automatic cycles, historical `organization_onboarding` decision record, projections
and receipt share the existing authorized organization transaction. The setup
snapshot is not current configuration and is never used as a client checkpoint.
See [onboarding.md](onboarding.md) for the decision and recovery semantics.

## Synchronization recovery

The synchronization indicator reports Zero's connection state (connecting,
offline, needs sign-in, error) and this tab's unconfirmed and rejected work;
expected application rejections stay in contextual feedback. When the session
expires or access changes, Zero stops and the workspace asks the person to
sign in again, then reconnects. When a membership is removed, its rows leave
every open subscription and the workspace returns to the organization list
with "Organization access has been removed." Only a membership the server
confirmed while the page was open counts: one the browser remembers from an
earlier visit does not, so reopening the address after removal shows that the
workspace was not found. A projection that is ever found
inconsistent with the domain is repaired with `rebuildProjections`; a lost
zero-cache replica is rebuilt from PostgreSQL (see
[recovery](../operations/recovery.md)).
