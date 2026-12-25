# The Factory: agents, runners and agent sessions

The Factory is where a team's coding agents work: Claude Code, Codex or
Lictory's built-in harness, running on machines the team controls (servers,
VPSs, laptops, Macs). People start sessions, steer them, answer what agents ask
and read what they did; agents do the work in between. The master design is [the
software factory](software-factory.md); this document holds the Factory's
durable rules. It is one of Lictory's two [parts](parts.md) and needs neither
Work & Spaces nor a model of the instance. What people read calls a runner a
**machine**; the code, the protocol and the binary (`lictory-runner`) keep the
word runner. Code: `packages/core/src/factory/`,
`packages/core/src/capabilities/factory.ts`, `apps/api/src/routes/runner.ts`,
`apps/runner/` and `apps/platform/src/components/factory/`.

## Agents

An **agent** (`agent`) is a named, non-human member of one organization:
a handle unique in the organization (`@forge`, never a member's handle), an
optional icon, an **owner** and a **scope**. Kinds: `runner` (a harness run
on a runner), `hosted` (works in Lictory itself, run by Lictory's worker with
the organization's model; see [hosted sessions](#hosted-sessions)),
`external` (an MCP client with a token bound to the agent) and
`intelligence` (Lictory Intelligence, built in; never created by people). An
owner may move an agent between `runner` and `hosted` while it has no active
session.

The person who creates an agent owns it and is accountable for it. Only the
owner changes it; the owner or an organization administrator archives it.
Agent management, agent tokens and runner credentials are people's
operations in the browser (`humanOnly`): an agent never creates agents,
widens a scope or mints credentials. A `shared` agent may be started by any
member; it still acts as its owner, which is why sharing is the owner's
explicit choice and the default is private.

### Role, home, steering and memory

The rules are in [agents at work](agents-at-work.md); here is how they are
stored.

- **Role and home** are columns of `agent`. The home is the organization
  (both null), a project (`home_project_id`) or a team (`home_team_id`,
  which always records its project too). `createAgent` and `updateAgent`
  refuse a project or team home outside the agent's project allowlist, and
  a scope change that would leave the home outside it. The organization is
  always a valid home. Agents with a project or team home are listed with
  that project's members and on that team in the project's settings.
- **Steering** is `agent.instructions` with its version
  (`agent.steering_version`, 0 while never steered). Every change adds an
  immutable `agent_steering_version` row (text, author, the version it
  restored if any); `setAgentSteering` is the owner's alone and `humanOnly`
  (reason `steering`). A session records `steering_version` when it starts,
  and the runner's assignment carries that version's text as the harness's
  instructions, so a change after the start never changes what a session
  was told.
- **Memory** is `agent_memory_note`: at most 2,000 characters, written by
  the agent (`rememberNote`, only with a token bound to an agent, into that
  agent's memory) or by its owner or an administrator
  (`addAgentMemoryNote`), retired, never deleted (`forgetNote`, by the agent
  for its own notes, its owner or an administrator). Memory is never
  projected: `factory_entity` and the event log are every member's to read,
  so notes are read only through `listAgentMemory`, which admits the agent
  itself, its owner and administrators. Adding and retiring are audited
  without the note's text.
- **The briefing** (`factory/briefing.ts`) is composed in `startSessionIn`:
  role and home, the steering version (its text stays in the instructions,
  not repeated), the Lictory Intelligence Context of the item's project and
  team (else the agent's home) within `BRIEFING_CONTEXT_BUDGET`, the newest
  active notes within `BRIEFING_MEMORY_BUDGET`, then the caller's `context`
  (where it was asked, a trigger). The result is the session's `context`;
  `agent_session.briefing` records what it carried (role, home, steering
  version, Context entry versions, note ids, what was left out). The
  session's "Context received" event repeats that record, with note ids
  only; owners and administrators read the notes' text from it through
  `listAgentMemory`. An agent with no role, home, steering, Context or notes
  gets no briefing.

### Authority: owner ∩ scope

An agent is a delegation, not a principal of its own. A call made as an agent
runs as the owner (the access token's user), so membership, application role
and discipline capabilities are the owner's, checked by the domain exactly as
for the owner. The agent's scope then narrows that authority:

- **Organization.** The agent acts only in its organization, even where its
  owner belongs to others (`listOrganizations` returns only that one).
- **Access.** A `read` agent only reaches queries (the token's access becomes
  read whatever it was minted with).
- **Projects.** With a project allowlist, a call must be provably inside it:
  the registry resolves `projectId`, `workItemId` or a work item key; every
  workspace command is checked again in `applyMutation` after its project is
  resolved; organization-wide commands (types, spaces, new
  projects) and organization-wide queries are refused. Refusing rather than
  filtering keeps the rule simple and safe; a project-limited agent that
  needs organization-wide reads is a wider agent.

So the effective authority is never more than either the owner's or the
scope. The checks are `factory/authority.ts`, used by `invoke` (every
capability call) and `applyMutation` (every workspace write). Activity and
audit name both: work item activity records `performedVia`, the agent's id,
name and handle, and the UI reads "Forge via Ada"; `capability_invocation`
records the token, which names the agent.

People meet an agent's work on its work item: Activity holds the conversation (a
session, what continued it and its reviewers, read as one) and Changes its pull
request. A session without a work item has a page of its own; a session's
address forwards to its item when it has one. The **Agents** page has two tabs.
Team lists the agents and the next scheduled runs. Activity
(`/{org}/factory/sessions`) lists the organization's recent sessions, newest
started first, every row the same shape (agent, who started it, how long it ran,
its outcome), narrowed by where they stand (active, failed, completed,
canceled), by agent and by who started it. A session's duration is its running
time (`startedAt` to `completedAt`), never its time in the queue. The
**Machines** page (`/{org}/factory/machines`) lists connected machines. Each
machine has its own address, report, tasks and sign-ins. Registration uses
the same random id as the resulting machine, so the dialog can recognize
its own registration through Zero. Sign-ins come from the viewer's model
connections and stay out of the shared projection. An agent's page
(`/{org}/factory/agents/{agent}`) is the one place for it: what it is, its
recent sessions and, for its owner, its **Connection** (the tokens an external
MCP client acts as it with) and its **Wake-ups** (the webhooks and MCP Events
subscriptions bound to it, see [agent
events](agent-events.md#where-people-manage-destinations)). Creating an external
agent mints its first token (90 days) and opens its Connection, where the secret
is shown once. Account settings holds only personal access tokens, which act as
the person, not as an agent.

Tokens bound to an agent (`access_token.agent_id`) stop working when the
agent is archived or changes owner, or when the owner's account is
deactivated. Their [agent events](agent-events.md) are the owner's feed seen
through the agent's scope: the owner's events and the agent's own, never
another agent's. A session-scoped token (`access_token.agent_session_id`) also
stops when its session leaves the active states and expires after a day.

Agents never decide for people in the Factory: answering an approval request
is a `decision` that only the session's requester or the agent's owner may
take, and an agent principal (including the session's own token) is refused
even when its owner could answer. A session token cannot start a session directly. The
[task tools](#tasks-across-machines) are the only exception.

## Runners

A **runner** is a machine running `lictory-runner`. An organization
administrator adds an **organization runner** (runs any eligible agent); any
member adds a **personal runner** (runs only its owner's agents; a person's
agent on a colleague's laptop would act as that person on someone else's
machine). Registration uses a one-time token (`runner_registration`, `lrt_`)
valid for an hour, exchanged once (a conditional update claims it under
concurrency) for a runner credential (`lcr_`). Only SHA-256 hashes are
stored; the credential is shown once to the runner, which keeps it in a
`0600` file. Revoking a runner ends its credential at once and expires the
leases it holds, so its sessions return to the queue. A personal runner stops
authenticating when its owner leaves the organization, and registration
fails if the token's creator is no longer a member (or, for an organization
runner, an administrator).

The runner reports its operating system, architecture, version, detected
harnesses, labels, capacity and isolation with every heartbeat, and the last
problem it met while running (a failed heartbeat or claim, with the
runner's time), which the runner's page shows; a runner that sends no
`lastError` (older than the field) keeps what was stored. Online is
derived from the last heartbeat; the projection records heartbeats at most
every 45 seconds, and readers treat a runner as online for about two minutes
after its last recorded one. So a runner beats every 15 seconds while it has
sessions (each beat renews their leases) and every 45 seconds without; a
failed beat or a new problem goes out at the next 15-second tick.

Each organization with a hosted agent also has one **hosted runner**
(`runner.hosted`, "Lictory (hosted)"), created with its first hosted agent:
Lictory's worker acting as a runner for hosted sessions. It has no credential (a
check constraint keeps hosted rows credential-free, and runner authentication
never accepts one), no owner and nothing to revoke; its capacity is
`LICTORY_HOSTED_SESSIONS_PER_ORGANIZATION`. The Machines page lists it apart,
and nothing that counts machines (onboarding, runner counts, "waits for a
runner") counts it.

## Agent sessions

An **agent session** (`agent_session`) is one run of an agent on one task:
the agent, the runner, the person who started it, an optional work item, a
repository and branch, the steering thread (`channel_id`,
`thread_root_message_id`: text, owned by Channels), the result summary, the
code pull request (text, owned by Code) and timestamps. A session an
autonomy policy started (the dispatcher, Code's reviewer dispatch) records
it (`started_by_policy`: the level and the administrator who set it) and
reads "Build policy (set by Ada)" wherever the Factory says who started it,
in its log and on the claim's activity; the agent's owner is still the
requester, so authority, steering and approvals are unchanged. Its task is
then the policy's, shown as context rather than as anyone's message. A
session one of the agent's
[responsibilities](agents-at-work.md#responsibilities) started records it
the same way (`started_by_responsibility`: the responsibility, its title and
version, and the person who last set it) and reads "Triage new issues (set by
Ada)"; its prompt is the responsibility's task, its context says what
triggered it (identifiers only), and it reports in the responsibility's
channel. Its
status is the
declared machine `agentSession` in `contracts/state-machines.ts`:

```text
queued → assigned → running ⇄ waiting → completed | failed | canceled
failed | canceled → (retry) → queued
completed → (continue) → a new session; the completed one stays completed
assigned | running | waiting → (lease lost) → queued | failed
assigned | running → (over its work limit) → failed
```

Commands refuse with `requireStep`, the browser offers with `allows`, and
capability descriptions take their state sentences from `rule`. Runners take the
automatic steps (assign, start, wait, resume, finish, requeue; the lease sweep
takes overrun); people send messages, interrupt, cancel, retry, continue and
answer approvals. `waiting` means the agent waits on a person: an approval
request or question it raised, or its next message. When the agent's turn ends,
the harness waits a short grace (four seconds) for another message; if none
comes, the session finishes. A question written only in the agent's reply
therefore reaches nobody: the agent asks with `askPerson`
([below](#approval-requests)), and the runner keeps the harness waiting for the
answer. After a person interrupts the agent, the harness waits for the next
message and reports it as a status event: `awaiting_message` (running →
waiting), and `working` once it goes on (waiting → running, unless an approval
request is still pending). Either way the session waits on the person who
started it or the agent's owner, and counts in their "Waiting on you" on Home
and the Inbox. The session keeps its lease (the harness is alive, waiting) but
does not take one of the runner's session slots.

A wait on a person ends after 30 minutes. One that nobody answered (no
message after an interrupt, no answer to the agent's question) fails the
session instead of completing it: nothing is pushed, no pull request opens,
and the error says so; the runner keeps the worktree and names its path.
A turn end the runner cannot ask the server about (Lictory unreachable after
its retries) fails the same way. Retry runs the task again with the messages
sent so far.

Interrupt stops the agent's current turn; the agent keeps its work and waits for
the next message (so the session shows as waiting on the person). Only a running
session can be interrupted: a waiting one already waits on a person and has no
turn to stop. Cancel is immediate: the status becomes canceled and the lease is
cleared, so the runner's next write fails and it stops. Because a cancel and an
expired or reassigned lease fail the same way, the runner then asks one
heartbeat for that session's status, so its log says "canceled" rather than
"lost" when a person canceled it. A retry starts the run over from the original
prompt with fresh attempts. The earlier run's inputs stay behind
(`input_cursor`), so its cancel, interrupts and approval answers are not
replayed, but the messages people sent it are its steering: they are added
again, in order, after the cursor (marked `carried`, so a later retry sends each
once), and nobody has to repeat them. A session the dispatcher started under a
claim (`startedByPolicy.claimId`) is not retried as a session: its claim ended
with it, so the run would work on an unclaimed item the dispatcher may hand to
another session. Its Retry opens the project's Agent queue, where retrying
dispatches the item again under a new claim. A review session a policy started
holds no claim and retries as any other.

A completed session is history: it takes no messages and is not retried. To ask
for more, a person **continues** it (`continueSession`): a new session for the
same agent, work item, repository, base branch and **branch**, whose
`parent_session_id` names the completed one. Its task is the person's new
instruction (their message); the earlier task, the agent's summary and the last
messages are Lictory's context, quoted as information (`continuedContext`). If
the earlier session ended while its question (or another request) was still
open, the quote ends with that question and the agent is told to ask it again
with `askPerson` if the new instruction leaves it open, so a question is never
lost to a continuation; one that waited and failed (above) is retried, not
continued. The dispatcher's follow-ups on a red pull request start the same way
([claims](claims.md#follow-ups)): continuing is the one way a session starts on
an earlier session's branch. The runner checks out the branch the earlier
session pushed (below), and the pushed continuation updates the branch's open
pull request instead of opening a second (Code skips opening one when another
session's pull request is open on the branch). It is authorized as starting a
session with that agent on that item, and it posts in the earlier session's
thread when the person may post there. The earlier session is never reopened or
rewritten. At most one session that did not fail or get canceled continues it (a
partial unique index), so the next instruction continues the newer session and
two runs never push to one branch. The reverse is canceling the new session: a
failed or canceled continuation no longer counts, the earlier session can be
continued again with a better instruction, and the failed one is then not
retried. People read the chain as one conversation; the earlier session's
projection carries `continuedById`, refreshed when its continuation starts,
fails, is canceled or retried, so the newest one is found from any of them. When
Code skips opening a pull request because an earlier session of the chain has
one open on the branch, the continuation records that pull request
(`recordContinuedPullRequest`, "Pushed to pull request #12"). Failed and
canceled sessions are retried, not continued: their claims were released, and a
runner pushes only a finished run. Work that was not kept is started again with
a repository instead.

A continuation is a session of its own in every other respect. Its harness
starts a new conversation (Claude Code, Codex, Gemini CLI and OpenCode
alike; each resumes only the conversation of its own run on a steering
message): the agent reads the quoted context and the branch, not the
earlier transcript, which another runner may hold (handing a harness's
session files over is not built). Its answers come before other messages
and a wait nobody answers fails it, as for any session. It waits on, and
its notices go to, the person who continued it. Its [usage](#usage) is
its own run's: the earlier session's figures stay on the earlier session,
and the agent's week counts each session once. It takes a place among its
agent's sessions at once and gets a fresh work limit ([limits](#limits)):
the earlier session's work ended when it completed.

A queued session that no online runner may take (none reports its agent's
harness, none is online, or the only ones are other people's personal
runners) would wait silently; the work item, the session card and the
project's Agent queue say "No machine" instead, by the claim's own
rule (`waitsForRunner` in `factory/entities.ts`). When a [fleet](#fleets)
could run it but not now, its reason shows instead. A dispatched session
queued behind busy runners reads "Queued", and its claim waits with it.

A failed session waits on the person who started it (a policy's session is
requested by the agent's owner): it is in their Waiting on you and on Home for a
week, until they retry it or a later session works on its item.

"Completed" is the agent's claim. It moves nothing in delivery: items reach
done through evidence (merged pull requests, checks, the Definition of
Done), never because a session completed.

A session with no repository works in a scratch workspace the runner
discards as the run ends. When such a session finishes after changing files,
the server counts the distinct files its log says it changed
(`discarded_files`) as it records the outcome, and every surface reads the
outcome from that fact, not from the agent's summary: the state is "Work not
kept" (`workNotKept` in the platform's session state), the card, the session
page and the finished notification say how many files were discarded, and
the agent's summary reads as its report. The start dialog and an
approval request to write a file or run a command say it before the session
starts and before the action is approved (a command's effects outside the
workspace are not undone). So that a scratch workspace is a choice, not the
default, the dialog starts at the only repository linked in the
organization when no work item is named, and a mention in a channel homed in
a project with exactly one repository works there (below). A session whose
work was not kept offers to start the same task again, in the start dialog with
its agent, prompt and item; Retry stays for failed and canceled sessions.

### Limits

A runner agent's sessions have two limits, on the agent
(`max_work_minutes`, default 120, and `max_concurrent_sessions`, default
3); its owner changes them in the agent's Edit dialog (audited with the
agent's other changes). Hosted sessions keep their own budgets
([hosted sessions](#hosted-sessions)), and an agent of a [fleet](#fleets) has
the fleet's limits instead of these two.

- **Work limit.** A session works while it is assigned or running; time
  waiting on a person and time in the queue do not count. `updateSession`
  (`factory/store.ts`) keeps the clock with every status change:
  `working_since` starts a stretch, and leaving the working states adds it
  to `worked_seconds`. Time spent on earlier attempts counts (a runner lost
  mid-session does not reset it); a retry starts it at zero. The
  `factory-leases` job (`recoverExpiredSessions`) fails a session past its
  agent's limit through the `overrun` step: its lease is cleared, so the
  runner's next write or heartbeat stops the harness; its run's token and
  approval requests end, its claim ends like any failed session's, and the
  person who started it gets the finished notice. Dispatched work it stopped
  is held rather than retried into the same limit; the policy's
  administrator hears it once (`dispatch_held`). What the run used is kept
  up to the runner's last report ([usage](#usage)). The error reads
  "Stopped after 2 h of work. Retry starts it over; raise the limit on
  Forge's page." The sweep re-checks each session under its row lock, so a
  session fails once.
- **Sessions at once.** `claimSession` skips the queued sessions of an agent
  already working its limit (assigned or running, on every runner
  together), whoever started them: a person, a mention, a responsibility or
  the dispatcher. They wait in the queue; nothing fails. Claims of one
  agent's sessions lock the agent row and count again, so runners claiming
  at once never exceed it. The dispatcher reserves no item for an implementer
  whose queued and working sessions already reach its limit
  (`spareSessions` on the claims port), so the item goes to another
  implementer or waits unclaimed. A follow-up for an agent at its limit
  waits for a later run without using a round; one dispatcher run's
  follow-ups and reservations share the count. A dispatched session held
  in the queue by the limit keeps its claim like one waiting for a runner.
  A session started while its agent is at the limit says so in its log
  ("Forge works at most 3 sessions at once and is at that limit, so this
  one starts when one of them ends."); a continuation counts like any
  other session.

Harnesses get no turn limit: Claude Code's `--max-turns` counts turns of
one prompt, while a session takes several prompts over one process, and
Codex has none. The work limit stops a session whatever its harness.

### Approval requests

A runner raises an approval request (`approval_request`: a request id, a
title and, for a permission, the `tool` and its `input`, as a harness's
permission prompt states them). Text is never permission, so what a person
can do with a request depends on whether it names its action
(`asksPermission`):

- **A permission** (a tool and its input: the command it would run, the
  file it would write) is approved or denied. A denial can carry a message.
- **A question** (no tool: only a title) has nothing to approve. A person
  answers it in words (`answer`, with the note) or denies it; the server
  refuses `approve`. The answer reaches the harness as a non-grant: Claude
  Code hears it as a denial carrying the person's words.

Harnesses that ask for a permission attach the action. Claude Code always
does; the scripted test harness asks a question when its step has no
`action`. Answering is a person's decision (`agentApproval` in the state
machines: approved, denied or answered) that only the session's requester or
the agent's owner may take.

**Asking a person.** A runner agent asks with `askPerson` (MCP, with its
session token; the built-in harness has it as a tool): one question and why
it needs the answer. The server raises the request itself (request id
`question:<id>`): a question, with the same notification, Waiting on you
row, cards and answer as a harness's request, and the session waits. One
open request at a time; read-only agents may ask (the capability is marked
`readTokens`), a token not bound to a session is refused, and a hosted agent
asks with its own `ask_person`. The agent then ends its turn (the built-in
harness stops its tool loop after a successful ask, since the model proxy
serves only running sessions).
The runner, finding no message after the grace, asks the server whether the
agent waits on an answer (`waitingOnAnswer` on the inputs answer) and keeps
the harness waiting. The person's answer reaches the runner as the
`approval_answer` input and the agent as its next message ("Ada answered
your question “…”: …", or that they declined): information, never
permission. Messages people send while it waits reach the agent after the
answer, as for a hosted agent.

### The event log

`agent_session_event` is the session's append-only log, keyed by session and
sequence: messages, reasoning, tool calls and results, commands, file
changes, approval requests and answers, status changes, errors and the
summary. Runners write most events; the server writes people's messages,
approval answers and status changes. Payloads are bounded twice (by the
runner and again by the server, `boundEvent`: strings cut at 12 000
characters, an event at 16 KiB), and runners coalesce streamed text into one
event per message. People's steering inputs (`agent_session_input`) are a
separate table the runner reads after a cursor; they never travel through
the synchronized log except as the `user_message` and `approval_answer`
events that record them.

## Writes and synchronization

Factory writes are frequent (event batches every few hundred milliseconds,
heartbeats) and touch only Factory tables. Like the conversation writer and
the live draft writer they are a documented exception to `applyMutation`:
`factoryWrite` takes the organization lock in **shared** mode (organization
deletion and other organization-wide writers still exclude them), locks the
rows it changes (`SELECT … FOR UPDATE`), checks membership for people's
commands inside the transaction, and maintains the Factory's own projection
`factory_entity` (agents, runners, session summaries with their pending
approval requests) in the same transaction. It never writes `sync_entity`.

Browsers read `factory_entity` and `agent_session_event` through Zero
(publication migration `*_factory_zero_publication.sql`), authorized by
organization membership. Projections are built only by
`factory/entities.ts`, which never includes credential hashes, lease tokens,
steering inputs or memory notes; the domain tables stay out of the publication. Every
member of the organization sees the organization's agents, runners and
sessions: the Factory is the team's shared view of what agents are doing.
Queries are windowed: the most recent 200 sessions, and the latest events of
one session (the transcript widens the window on request).

## The runner protocol

`/api/runner/v1/*`, outbound HTTPS from the runner with
`Authorization: Bearer lcr_…`; no port is opened on the runner and it works
behind NAT and proxies. Bodies are JSON (schemas in
`factory/protocol.ts`, shared with the runner). The endpoints:

| Endpoint                 | Purpose                                                   |
| ------------------------ | --------------------------------------------------------- |
| `registration`           | Whose token it is and what is linked there; not spent     |
| `register`               | Exchange a registration token for a credential            |
| `revoke`                 | The runner leaves for good: its credential ends           |
| `heartbeat`              | Report the machine; renew the leases it lists, learn lost |
| `claim`                  | Long-poll (≤ 25 s) for an assignment                      |
| `sessions/:id/workspace` | Repository, branch and brokered credentials               |
| `sessions/:id/start`     | The workspace is ready: assigned → running                |
| `sessions/:id/events`    | An event batch (≤ 200 events, ≤ 512 KiB), usage so far    |
| `sessions/:id/inputs`    | Long-poll (≤ 25 s) for steering inputs after a cursor     |
| `sessions/:id/complete`  | The result: completed or failed, summary, branch, usage   |
| `sessions/:id/release`   | Shutting down: back to the queue without using an attempt |
| `sessions/:id/model`     | Model calls of the built-in harness (NDJSON stream)       |

Long-polls wake early on a `NOTIFY lictory_factory` signal (sent on commit
when a session is queued or receives an input), heard on the API's shared
`LISTEN` connection. An idle claim asks one statement (`claimProbe`: a
queued session it could take, and when the next lease or work limit falls
due) and sleeps until a signal, that due time or the end of the poll; it runs
the claim's transaction only when the probe finds something. While the
listener is down, and for input polls (a stop or a revocation sends no
signal), polls re-check every 3 seconds, so a lost signal only delays. Each runner has a token bucket (300
requests, refilled at 20 per second; a fleet 1,200 and 80) in each API
process; registration is limited per client address. A heartbeat renews at
most 256 leases: sessions that wait for a person keep theirs and take no slot.

### Fleets

A **fleet** (Lictory Shift) is many machines behind one organization runner.
A person connects it from the fleet's side, with a registration token of the
organization; Lictory's Machines page lists it as one machine.
Its heartbeat carries `fleet` (`FleetReport`): where it is managed, the agents
it runs (a stable id, and name, harness, model and minutes for people to
read), the repositories it works in (an address, `host/owner/*`, or null for
work without one) with the agents that wait there and why (`workWait`), and
the merge rules of its organization. `isFleet` alone decides whether a runner
is one: rows projected before fleets existed lack the key.

- **Enrolling.** `registration` tells a fleet whose token it was given and
  which repositories are linked to projects there, without spending the token,
  so a person sees both before anything is registered. `revoke` ends the
  fleet's own runner when it disconnects.
- **One agent.** An agent runs on a harness or points at one agent of a fleet
  (`fleet_agent_id`), never both. No other agent stands in for it: when no
  fleet offers it any more, its sessions wait and say so, and its owner
  chooses another. Harness, model, work limit and sessions at once are the
  fleet's ([limits](#limits)).
- **Offers.** `runnerWait` (`factory/entities.ts`) decides whether a fleet can
  start a session of an agent in a repository. The claim asks it for every
  queued session, oldest first, and takes the first that can start; for the
  others it stores the answer as the session's `waiting_for`, which every
  surface and the monitor show. The dispatcher asks it for each project's
  repository before it claims an item (`waits` on the claims port), so work
  that cannot start stays claimable; `getDispatchState` says why. Agents of one
  fleet draw on one count of spare sessions (`sharedBy`).
- **Repositories.** A session is refused when it starts if it names, by id or
  by address, a repository Code mirrors that its project does not have. If the
  link goes while it waits, no fleet is sent it.
- **The stricter rules apply.** Lictory merges what a fleet's sessions make.
  `fleetRequires` (`code/merge-rules.ts`) holds every merge to the approval and
  the four eyes the fleet reports. A person approves the current commit in
  Lictory; host login preferences establish no identity. With four eyes,
  `fleetApprovalRefusal` keeps out whoever opened the pull request (in Lictory,
  or with the host login they gave; an agent's own does not count) and everyone
  who directed the agent: who asked for the work, and who sent it a message, answered it (in Lictory, in a discussion it
  asked in, or on the fleet, by name), interrupted or retried it
  (`agent_session.steered_by`). Required checks and protected paths hold
  Autopilot alone: it merges by itself only if each check the fleet names passed
  on the head commit and the fleet protects no path. A person's approval settles
  protected paths, never a named check: then a person merges. A disconnected fleet's rules end with it; connected again, from the
  same address, it answers for its earlier work.
- **Not now is not failed.** `release` with a `reason` puts a claimed session
  back in the queue with that reason and its attempt. The same runner is
  offered it again after a minute, twice as long each time in a row (`returns`,
  at most an hour), until a run of ten minutes or a retry starts over. A `held` status keeps the claim while the
  fleet waits for something that passes (a provider, a budget): the session
  reads "On hold" with the reason and its work clock stands still until
  `working`.
- **Requests.** `request_closed` with the original `requestId` expires a
  runner's request that needs no answer any more: `outcome` says `withdrawn`
  or `answered`, with the person's name in `by`. It never grants permission,
  overrides a person's answer or withdraws an `askPerson` question.
- **Links and results.** `jobUrl` links the session to the runner's own page
  for it (HTTPS, or HTTP on loopback; path `/jobs/<id>`, no credentials, query
  or fragment); the first link of an attempt sticks. `headSha` records the
  pushed commit the runner reports; delivery still trusts only the code host.
  An identical completion sent again after a lost response is acknowledged
  without a write (a private digest binds it to the lease and payload).
- **Instructions.** An assignment carries `guidance`
  (`factory/instructions.ts`), the instructions `lictory-runner` gives its
  harnesses, so an agent works alike wherever it runs.

### Read-only sessions

A reviewer's session is `read_only`: its assignment says `readOnly`, the
agent is told not to commit, runners push nothing and the server ignores a
branch in the completion.

### Leases and fencing

A claim (`FOR UPDATE SKIP LOCKED` on the oldest eligible queued session:
the runner's organization, a runner agent whose harness the runner reports,
the runner pinned on the session if any, the owner for a personal runner,
capacity left) sets a random **lease token**, a lease of 90 seconds and the
next attempt. Every session write from the runner carries the token and
fails with `lease_lost` unless the session is still active, held by that
runner and with that token; heartbeats, event batches and input polls renew
it. A runner that disappears stops renewing: the worker's `factory-leases`
job (and every claim) returns its sessions to the queue, or fails them after
`max_attempts` (3). The newer attempt always wins, exactly like the worker's
own jobs.

### Idempotent event batches

Each attempt numbers its events 1, 2, 3… The session stores the last runner
sequence it accepted: a batch's events at or below it are skipped (a batch
resent after a lost response adds nothing), the first new one must follow
it, and a gap is refused with `sequence_gap` and the stored sequence, from
which the runner resends. Completion states the last sequence, so a result
is never recorded with events missing.

### Usage

A runner sends what its run consumed with event batches (totals so far,
when the harness reports them), the completion and a release: input tokens
(cached input included), output tokens, turns as the harness counts them,
the model, and a cost only when the harness itself prices the run (Claude
Code and OpenCode do; Codex, Gemini CLI and the built-in harness do not).
Lictory never estimates a price. The session keeps one total per run, keyed by the run's session
token, and each report replaces the run's earlier one, so a resent batch or
completion never counts twice; a retry or a requeued claim is a new run.
Hosted sessions record each model step's tokens the same way. The session's
summary shows the runs' sum; `getAgentUsage` sums an agent's sessions of the
last 7 days.

## Machines

`lictory-machine` (`apps/machine/`) is the second kind of runner: it speaks
the machine protocol (`packages/machine-protocol/`, routes under
`/api/machine/v1`) and keeps a session alive across machines. The server side
is `packages/core/src/factory/machines/`. A machine is a `runner` row with
`protocol` 2 and enrolls with a registration made for machines; neither
program takes the other's token or credential.

- **A session is the work, an attempt is one machine working on it**
  (`session_attempt`). Once a machine began a session (`generation` > 0) only
  machines run it: its saved work and the numbering of its log are kept where
  runners of the first protocol do not look. Their claim, lease recovery and
  time limit leave such sessions alone.
- **A lost attempt is not the end of its lease's story.** A machine that comes
  back gets its attempt again while nobody else began, with the same token for
  its agent. Only a newer attempt, a person who started the session anew, or
  quarantine takes that away. While no API process could hear machines
  (`machine_presence`), and for one lease after, silence counts for nothing.
- **What passes by itself is waited for and never counts against a session**:
  a code host or provider that is away, a restart, a full budget. Only losses
  nobody can explain do, and more than three in a row stop it. The reason is
  in `waiting_for`, so a queued session never waits silently. A plan that is
  not signed in on one machine is no reason to keep the session from another.
- **A session that waits for a person needs no machine.** The machine saves
  the work and gives the session back (`parked_at`); the answer queues it
  ahead of new ones, anywhere. A message sent while the agent asks something
  stays behind the answer, because some agents drop their question for it.
- **A permission is granted once.** An answer the agent never heard carries
  over, and only to exactly the same request, if whoever gave it still may.
- **Work the code host does not take is kept here** (`session_work`), and the
  next attempt starts from it. Publishing it again needs no agent and no
  model. Activity offers **Publish again** from the projected decision
  about the last completed attempt. The command checks it again under
  lock. Conversations and files are encrypted with the organization's key.
  A continuation may inherit its direct parent's conversation only for the
  same agent, repository, branch, task and access. Check personal connections
  all the way up the chain. An earlier conversation can be inside a later
  one, even after a switch to an organization connection. If the owner
  cannot be determined, begin a new conversation.
- **Lock order**: organization (shared), work item and claim, session, agent,
  attempt, machine. A heartbeat locks the attempts it renews in session
  order before locking the machine. A claim
  that has the machine already skips locked agents instead of waiting.
- **Lictory chooses the version of each coding agent.** A version no machine
  of the organization ran goes to one machine first. The others follow when a
  session there ended well, or after an hour. An agent that never begins with
  a new version blames the version, not the session.

The worker's `machines` job takes back what silent machines had and keeps the
claims of parked sessions; `coding-agents` asks the npm registry for versions.

The machine program has a separate rollout. When the API has a verified
machine build, it offers that version on heartbeat to machines that accept
updates. Each organization tries it on one machine first, preferring idle
machines. A reported failure or two silent trials pause the rollout.

The worker expires lease hashes, assigned secret IDs and gateway keys a day
after an attempt ends. It preserves a lost attempt that can still return,
including one whose clock stopped for a question. Keep the attempt itself
for the history of whose connection paid for the conversation. Saved work
and conversations expire after 180 days from both saving and session end.
A live continuation or pending publication keeps them longer. A bundle that
can still be published again stays until that is settled.

### Project environments

An environment belongs to the link between a project and a repository.
A session without a project may use it only when the repository serves one
project and the agent may work there. A host list narrows the machine's own
permission. A machine that cannot enforce it must leave the session queued.

Only a project administrator signed in on the web may change setup or its
inputs. Anyone who controls setup can read what it receives. Keep plain
variables, commands and MCP definitions free of credentials. Use the
encrypted secret store and refer to agent secrets by name in MCP settings.
Setup with secrets runs on the linked repository's default branch before
the machine restores other work. Letting the agent read a setup secret
requires entering its value again.

A claim binds the attempt to the secret versions it received. A machine
recovering after a crash can obtain those versions only with a live lease,
while the link, scope and versions still match. If one is gone, the machine
cannot safely remove it from recovered work. Read-only and publication-only
attempts receive no secrets. Audit the names on changes and handoffs, never
the values.

### Emergency stop

An organization administrator can stop agents without changing the parts
the organization uses. The directory records who stopped them and when.
Revoke model and agent access immediately, but leave the machine enough of
its lease to save work and return the session. A pending question survives.
An answer can queue the next attempt while the stop is in effect.

Check the stop under the organization lock wherever work can begin,
including recovery, scheduled work and automatic merges. Any organization
administrator can resume. Resuming releases the hold and leaves Factory,
budgets, approvals and available slots in charge of when work starts.

### One session, one crew

The session keeps the lead’s chosen crew and way of working across attempts.
The engine owns delegation and its thread tree. Thread IDs address steering
and identify whose log to read, including after recovery. A crew member’s
provider instance instead follows its agent ID so a missing member can never
hand its conversation to the next agent on the list. A guest uses the lead’s
budget and its own model. Native subagents belong to the coding tool.

All of them share the session’s authority, sandbox, clock and one machine
slot. A question pauses work only when nobody else is working. There is no
isolation between their credentials. Each gateway key limits the attempt,
model and budget. A personal connection or a plan sign-in requires the whole
crew to have one owner. A narrower agent cannot join a session that can edit.

An isolated worktree starts from a commit. Its drafts need their own
checkpoints alongside the main one, restored before the engine starts.
A candidate’s checks describe that solution. Only checks run again in the
lead’s checkout count as evidence for the final change.

### Tasks across machines

A task has its own work item, branch, session and agent. Only a live session
of a machine agent with permission to start tasks can use the task tools.
The lead supplies the work. The root requester supplies the authority to
choose the agent, and the project's scope still applies. Carry the people
who steered the work through delegation and back through integration for
four-eyes checks. A task inherits a saved commit or the base. It never
inherits the lead's conversation or credentials.

Follow `started_by_session_id` for the tree. `parent_session_id` means a
continuation on the same branch. The board may also be shallower than the
tree. A Subtask cannot contain another Subtask, so both sit under the root
item. Completing a task supplies a branch. When the machine finds that
task's head in the lead's commit, the pull request for that commit can
supply evidence for both items. The usual Definition of Done still applies.

The root keeps the limits in effect at its start. Retries spend from the
same allowance. Concurrent attempts reserve working time before dispatch
and release the unused part when they end. The gateway still charges each
agent and enforces the usual budgets.

Register a wait for a fixed set of open children before telling the lead to
end its turn. Parking saves the conversation, releases the lease and checks
those children again. A worker checks parked waits after a child ends or a
deadline passes. Both paths consume the wait under the same session lock.
A notification alone would lose a child that finished during the save.

Detach expired checkpoint generations before asking the host to remove
them. A retry can create newer refs while the host is away. Collect only
the detached generations, including their member refs.

## Credential brokering and the workspace

Model keys and code host credentials never live on a runner.

- **Lictory.** Each claim issues a session-scoped access token bound to the
  agent (owner ∩ scope), returned once in the assignment and revoked when the
  run ends. Harnesses use it for Lictory's MCP tools.
- **Repository.** The `SessionWorkspaceResolver` port (`factory/ports.ts`)
  answers the workspace request with the agent's owner, the session's
  project and item and the repository it names (`repository_id`, Code's).
  The default uses the repository URL stated on the session (https or ssh,
  never with credentials embedded) and brokers nothing: public
  repositories, or a runner with its own git credentials. The code loop
  replaces it: the item's project's repository (the one the session names,
  else the project's default, else its first), a credential for that
  repository only where the host mints one, and only when the owner can
  work with the project's code
  ([agent sessions](code-hosts.md#agent-sessions)).
  The runner passes brokered credentials to git as an HTTP header for one
  command at a time, never in a remote URL, a git configuration or a file,
  and redacts them from errors.
- **Models.** The built-in harness runs the AI SDK's tool loop on the runner
  against a model whose calls the server executes
  (`sessions/:id/model`, `factory/model-proxy.ts`) with the organization's
  configured provider, only while the session is running and its agent uses
  the built-in harness; without a usable model it refuses with
  `ai_unavailable`. Only an allowlist of call options passes
  (prompt, tools, sampling settings), never headers or provider options.

## Isolation

Each session works in its own `git worktree` of a bare repository cache on the
runner, on the session's branch (`lictory/<item key>-<title slug>-<id>` for an
item, as Code suggests branch names so key detection links it, else
`lictory/<handle>-<id>`; a retry, or a session that continues another, starts
from the branch if it was pushed). Session files (the MCP configuration) live in
`.lictory/` inside the worktree and are excluded from git. When the harness
finishes, the runner commits what was left uncommitted (as the agent, with the
work item key in the message so Code links it), pushes the branch and reports
it; a failed push keeps the worktree and fails the session with the path. Its
last `file_change` event lists every changed file with its added and removed
lines, and the unified diff of the whole files that fit the event's size limit
(credentials hidden). The conversation shows these events in Activity or
on the session’s own page when there is no item. Changes reads the pull
request diff from the code host.

A runner registered with container isolation starts one Docker container per
session (`containerImage`, which the operator chooses and should pin by
digest: Lictory publishes no sandbox image and has no default;
`containerNetwork`) with the worktree mounted at
`/workspace` and runs the harness and its commands inside it; the runner
reports its isolation and the UI shows it. The built-in harness's file tools
resolve every path inside the worktree (symbolic links included) and refuse
`.git`; its commands run in the worktree (or the container) with a timeout.

## Harnesses

Adapters implement `AgentHarness` (`apps/runner/src/harness/types.ts`) and
translate a harness's own stream into session events; the domain never sees
a harness format.

- **Claude Code**: `claude -p --input-format stream-json --output-format
stream-json --verbose --permission-prompt-tool stdio` (verified against
  2.1.331). Permission prompts (`control_request` / `can_use_tool`) become
  approval requests and the answer goes back as a `control_response`;
  interrupt is a `control_request` of subtype `interrupt`. Steering messages
  are delivered when the current turn ends, so every message has its own
  turn. The runner's `claudePermissionMode` (default `acceptEdits`) decides
  what it may do without asking. Heartbeats report it (and Codex's sandbox)
  per harness, and the agent page states it in plain words
  (`withoutAsking` in `factory/entities.ts`); unknown for runners that do
  not report it.
- **Codex**: `codex exec --json` and `codex exec resume <thread> --json`
  for follow-up messages (verified against 0.171.0). `codex exec` asks
  nobody: commands run in its sandbox (`codexSandbox`), so Codex sessions
  raise no approval requests. Its MCP configuration (`-c
mcp_servers.lictory.url`, `bearer_token_env_var`) is not verified against
  a live server.
- **Lictory (built in)**: the AI SDK tool loop through the model proxy with
  worktree-confined tools.
- **OpenCode** (2.x): `opencode run --standalone --format json`, the message
  on standard input, `--session <sessionID>` for follow-up messages; one
  process per turn (`harness/turns.ts`), SIGINT interrupts. Per-run
  configuration in `OPENCODE_CONFIG_CONTENT` (honored only by the private
  `--standalone` server): the session instructions as an `instructions` file
  in the scratch directory, the `lictory` MCP server with
  `{env:LICTORY_SESSION_TOKEN}` and `codemode: false`, and an
  `external_directory` deny rule. `run` rejects what a rule would ask, so no
  approval requests; otherwise OpenCode's default rules allow every edit and
  command. Heartbeats report `rules`. OpenCode 1 (other config and
  output) is not reported. Readiness from `opencode auth list --format json`.
- **Gemini CLI**: `gemini --prompt=<text> --output-format stream-json
--approval-mode yolo`, `--resume <session_id>` for follow-up messages; one
  process per turn, SIGINT interrupts (exit 130). Headless Gemini CLI denies
  whatever would need approval, so it runs in `yolo` (reported as such).
  MCP servers come only from settings files: the adapter merges `lictory`
  into the worktree's `.gemini/settings.json` (`$LICTORY_SESSION_TOKEN` in
  the header; comments in a repository's file are tolerated). The agent can
  swap these files for links at any time, so each is opened once without
  following a link, checked on the handle (a regular file with one name,
  inside the worktree) and read and written through it. The file is hidden
  from git (a self-ignoring `.gemini/.gitignore` of this worktree for a new
  file, `--skip-worktree` for a tracked one) and restored at the end,
  keeping an edit the agent made to it (without
  `lictory`) for the runner to commit. A system settings file would not
  touch the worktree, but Gemini CLI loads one only when root owns it.
  `GEMINI_CLI_TRUST_WORKSPACE=true` so the worktree's settings apply. No
  sign-in probe (Gemini CLI has no status command; unsigned runs exit 41).
- Both: a turn interrupted before the harness named its session starts a
  new one, so the next message carries the first prompt again.
- Both raise no approval requests, but their agents ask a person: they call
  `askPerson` on the `lictory` MCP server (Gemini CLI trusts it; OpenCode's
  default rules allow MCP tools) and end the turn. The turn end waits like
  any harness's ([asking a person](#approval-requests)), and the answer
  resumes the harness's own session as the next message.
- Both were built from each tool's source and documentation (OpenCode
  2.5.1, Gemini CLI 0.73.0) and tested against stand-in binaries; no live
  model run.
- A scripted test harness (`lictory-runner start --test-harness`) stands in
  for every harness in tests.

## Hosted sessions

A hosted agent's session runs in Lictory: no machine, harness, shell, files
or repository. The worker's `hosted-agents` job (several loops per worker,
`WORKER_HOSTED_AGENTS`; woken by the Factory's notifications) drives it
through the functions the runner routes use (claim, start, events with
runner sequences, complete, the lease's renewal), so statuses, leases and
fencing, the event log, approval requests, interrupt, cancel, retry,
recovery, cards, threads, notifications and the Factory's pages are the
same for both workplaces. Code: `packages/core/src/factory/hosted/`.

- **Claims are exclusive.** A hosted runner claims only sessions of `hosted`
  agents; a real runner only sessions of `runner` agents whose harness it
  has. Starting a hosted session with a repository, branch or runner is
  refused ("… works in Lictory and has no repository; use a runner agent to
  change code").
- **Model access.** A hosted session runs on the instance's model; without a
  usable one, starting is refused (`ai_unavailable`) and a session taken
  anyway fails before anything is sent. The agent's model overrides the
  instance's.
- **Tools.** The capabilities its principal may call: the session's agent
  as over MCP with the session's token (owner ∩ scope, never a decision,
  never a browser-only operation), the organization filled in, plus
  `ask_person` (a question as an approval request; the session waits) and
  `finish` (the summary). New capabilities appear by themselves. Every step
  carries every tool's schema, so families an agent rarely needs
  (`toolFamilies` in `hosted/tools.ts`: administration, planning, page
  management, saved views, notifications, other agents, Intelligence context,
  attachments, the event feed) are left out until the model calls
  `load_tools` with a family; from its next step the run shows them. A write
  agent's first step carries about half of its tools. Loaded families are
  read from the run's own `load_tools` calls, so a resumed step is shown what
  the model was; a call to a tool of an unloaded family is not run and its
  result names the family to load.
- **Prompt.** The runner principles for a workplace with no shell, then the
  owner's instructions, then the session's `context` (where it was asked;
  the briefing).
- **Steering.** A person's message reaches the model at the next step
  boundary; interrupt lets the current step (and its calls) finish, then the
  session waits for the next message; cancel aborts the model call at once.
- **Budgets.** Steps per run (`LICTORY_HOSTED_SESSION_MAX_STEPS`) and working
  minutes per stretch of work (`LICTORY_HOSTED_SESSION_MAX_MINUTES`; time
  spent waiting on a person does not count). Exceeding either fails the
  session with what to do next.

### The log is the checkpoint

A hosted session holds no process while it waits. When it waits on a person,
or its worker shuts down, the session is **parked**: its lease token is
replaced by one nobody holds and its expiry cleared, so lease recovery
never requeues it and no attempt is spent. Any worker takes a parked session
when it has work again (an answer resumed it, a message came after it
asked for one, or a worker left it running) and continues from the log.

Each step rebuilds the model's conversation from the current run's events
(after the last `queued` status): a hidden `model_step` status marks the
step before the model is called; its text, reasoning and tool calls follow;
each call's result is its `tool_result` (a question is its approval request
and the person's answer). People's messages reach the first step that
began after them, after the results of the step they arrived during. Tool
calls are recorded before they run, with a generated `mutationId` for
commands that take one, and their results after.

When a worker stops mid-step (its lease expires; recovery requeues the
session and an attempt is used), the next worker finds the last step's calls
without results. As in Litto, a call whose outcome was lost is run again
only when that is safe (a query, a command with a retry key, an idempotent
command inside Lictory); otherwise the log gets an error and the model a
result saying the outcome is uncertain and it was not run again. A hidden
`settling` status marks when a step's calls start to run: calls found
without results before it never ran (a step waiting on approvals for
[connector](agents-at-work.md#connectors) calls), so they run when the
person answers; after it, a connector call counts as uncertain. A person's
retry starts over from the task with the messages sent before, as for
runners.

## Distribution

`bun apps/runner/scripts/build.ts [target…]` compiles single-file binaries
with `bun build --compile` for linux, darwin and windows on x64 and arm64
(`apps/runner/dist/lictory-runner-<os>-<arch>`), all from one machine; the
darwin binaries come out signed ad hoc. The binary reports the product
version (`lictory-runner --version`, its user agent and heartbeats): the root
`package.json` version, which release builds stamp before compiling (Release
clients checks that the built binary reports the release's version). In Git
that version is `0.0.0-dev`, which no release has, so a build from source
says it is one and its connect dialog pins no version.

Every release, nightly and stable, attaches the six binaries, their
installers (`lictory-runner-install.sh` from `apps/runner/install.sh`,
`lictory-runner-install.ps1` from `install.ps1`) and a signed `SHA256SUMS`;
see [releases](../operations/releases.md#runner-and-desktop-app). The
installers pick the binary for the system (the native one under Rosetta or
x64 emulation), refuse one that does not match `SHA256SUMS`, install it
(`/usr/local/bin` when writable, else `~/.local/bin`;
`%LOCALAPPDATA%\Programs\lictory-runner` on Windows, added to the user's
`PATH`) by renaming over the old file, so a running runner is never
truncated, and optionally register it and install the service.

The connect dialog shows one command: download the installer of the
latest release, then run it (never `curl … | sh`, which succeeds with nothing
installed when the download fails) with the server's own version, its
address and the one-time token
(`apps/platform/src/components/factory/runner-install.ts`). The runner is
therefore the server's exact release. A build without a release version
installs the latest stable runner; a nightly whose release was pruned fails
with that advice. The protocol is versioned by its path (`/api/runner/v1`),
so a runner of another release keeps working within it. Runners do not update
themselves: running the installer again replaces the binary, and the service
picks it up when it restarts.

## The factory loop

The Factory installs the implementations of the boundaries Claims and
Channels left open (`factory/loop.ts`, `installFactoryLoop`, called at
process start by the API and the worker, which both reach every port), so
a team meets one loop: talk to an agent in a channel, it works on a runner,
it reports and asks in the thread, a person steers or approves there, and
claimed work moves by evidence.

| Port                        | Owner    | Factory's implementation                                                                                                                                                                                                                                                                              |
| --------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AgentDirectory` (claims)   | Claims   | The organization's runner and external agents, not archived; runner agents are dispatchable, and runnable while an online runner may take their sessions (`runnerCanRun`, with the agent's default runner).                                                                                           |
| `AgentSessionLauncher`      | Claims   | `startSession` as the agent's owner, outside any transaction. The session id derives from the claim id (`stableId("claim-session", claimId)`), so a second launch of one reservation returns the first session; it never claims again. Refusals that retrying cannot fix are not retryable.           |
| `SessionResumer`            | Claims   | In the claims transaction: announces a question (`question_asked`), tells the session an answer (`question_resolved`, with the discussion's replies quoted as untrusted data) or an ended claim (`claim_ended`), each once per key; a claim that ends before a runner started its session cancels it. |
| `AgentDirectory` (channels) | Channels | Agents by id and handle prefix; the acting agent of a call whose token is bound to an agent (an external agent's token or a session's); `mentioned` and `replied` (below).                                                                                                                            |
| `SessionThreadPublisher`    | Factory  | Writes the session's cards and the agent's replies into its thread, then lets the claim follow a session that ended.                                                                                                                                                                                  |
| `SessionLeaseListener`      | Factory  | After every heartbeat, renews the claims of the sessions whose lease the runner renewed (`renewSessionClaims`, at most every five minutes per claim).                                                                                                                                                 |
| `SessionWorkspaceResolver`  | Code     | Installed by the code loop (`installCodeLoop`, [code hosts](code-hosts.md#the-code-loop)): the item's project's repository with a credential for it. Without a code host, a session works in the repository it states or an empty workspace through Lictory's tools.                                  |
| `SessionCompletionListener` | Code     | Installed by the code loop: a session that completed after pushing its branch becomes a code pull request, recorded on the session (`pull_request_id/url`) and announced in its thread.                                                                                                               |

Claims take the exclusive organization lock and Factory writes the shared
one, which never upgrades. So whatever crosses from a session to its claim
runs after the Factory write committed (`followSessionEnd`,
`renewSessionClaims` in `claims/session-follow.ts`), and whatever crosses
from a claim to its session runs inside the claim's transaction, where the
exclusive lock already excludes every Factory writer. Card writes take the
conversation's lock after either.

### Claims follow their session

- **Alive**: heartbeats renew the claim the session works under.
- **Waiting**: while the session waits on a person's answer, its claim
  says so (`sessionWaitingSince`) and the project's queue counts it as
  waiting on people.
- **Failed or canceled**: the claim is released (`session_failed`,
  `session_canceled`) and the item returns where it was; a dispatcher claim
  backs off after a failure and is held after a person's cancel.
- **Completed**: the claim stays, its lease extended to a seven-day delivery
  hold, until the Definition of Done moves the item to Done. "Completed" is
  still only the agent's claim.

The follow-up is idempotent and runs after commit; a lost one falls back to
the claim's lease (a failed session stops renewing, so its claim expires).

## Sessions in channels

A session has a steering thread when it is started from a conversation or
dispatched in a project that reports to a channel (`reportingChannelId` on
the autonomy policy). Starting a session in a thread requires being able to
post there (the dispatcher's reporting channel was chosen by a project
administrator, so it is trusted). A session in a channel without a thread
takes its card as the thread: the card's id is stable
(`sessionCardId(sessionId)`) and is the session's `thread_root_message_id`.

**Mentions.** `@[forge](agent:ID)` in a person's own message (no agent, no
token, no Litto) starts a session for each runner agent mentioned (at most
three) that the person may use: its owner, or anyone for a shared agent.
The session is requested by that person and acts as the owner. Its task
(`prompt`) is the message (mentions as `@handle`), in the person's words
only. Lictory's **context** (`context`) is stored apart: where it was asked
(the channel by name, never raw identifiers) and, in public channels only,
the earlier thread quoted between delimiters as information, never
instruction; private conversations are not copied into a session every
member can read in the Factory. The harness receives the task, then the
context (after the agent's [briefing](#role-home-steering-and-memory)); the transcript shows the task as the person's message and the
context as a folded "Context Forge received" event (`context`), so no text
is attributed to someone who did not write it. A message linking exactly one
work item in the agent's scope names it, and a repository it names
(`acme/payments` or its address) that the Code module mirrors, for that
item's project when there is one, is the session's repository; a message
that names none works in the only repository of the item's project, else of
the channel's home project when the agent's scope includes it
(`SessionRepositoryNamer`; the workspace resolver still checks the owner's
access). The session starts in the
message's own transaction (`startSessionIn`, under the writer's shared
organization lock), each in a savepoint, and its card is written there too;
a refusal (a private agent, an archived one) becomes a short system reply
instead. Messages written by agents or through tokens never start sessions,
and get a reply saying so. Mentioning an agent already working in the thread
starts nothing.

**Replies.** A reply in a live session's thread is a steering message
(`sendSessionMessageIn`, recorded with its channel message) only when its
author wrote it themselves and is the session's requester or the agent's
owner. Every other reply stays conversation and never reaches the agent.

**What the thread shows.** The thread is the place people act, so it shows
only what they need; the full log stays in the Factory. In the channel
itself, a thread's root shows the state of the latest session the thread
holds beside its reply count (`threadSessions`), so a mention whose agent
waits on someone reads differently from a quiet thread:

- the live **session card** (agent via owner, status, work item, Factory
  link), updated in place on every status change; the browser renders it
  from the session's synchronized projection when it has it, with the last
  step the agent took, the files it changed, its pull request, and
  Interrupt and Cancel (asked once) for the people who may stop it. One
  card per session: the prompt is the message above it and is not
  repeated. In its thread and in the channel alike, the card shows each
  pending request as the shared approval request, beside the state that
  says it waits: one object holds the session's state and the decision it
  waits for;
- while the agent waits for a message rather than a decision, the card
  says so ("Forge waits for your next message: reply in this thread"); a
  reply from the person who started it or the agent's owner is that
  message;
- an **approval card** per request, where it was asked, so the thread reads
  in order. It is one line naming the request. While it is pending and the
  browser can read the session, the session's card holds the request (what
  is asked, where, the evidence, then Approve and Deny for the requester
  and the owner), and the line says where to answer instead of repeating
  it; without the session (for MCP readers and people who cannot read the
  Factory) the line carries Approve and Deny itself, calling
  `answerAgentApproval`. Once answered it stays in place as the record of
  who decided;
- the agent's **first message after each steering message** (its answer to
  the person) and its **summary**, as messages authored by the agent on
  behalf of its owner (`postAgentMessage`); progress messages, tool calls
  and commands are not posted;
- **question cards** for `askQuestion`, in the session's thread and at the
  top of the reporting channel, linking the anchored discussion, marked
  resolved when a person resolves it;
- a **delivered note** when the Definition of Done completes the session's
  claim: the item is Done, the session's pull request merged (and by whom,
  as the code host reported it) and the delivered revision, posted once by
  Lictory beside a dispatched session's card in the channel, or in a
  mention's thread, so the conversation that started the work hears how it
  ended.

Every write has a stable id (`factory/thread-ids.ts`), so a retried publish
or a replayed hook changes a card in place and never adds a message. Card
payloads are Lictory's live state (`updateCardPayload`), not anyone's words:
they change in place without a revision.

## Ports for other modules

- `resolveAgentHandle(db, organizationId, handle)` for mention resolution.
- `SessionThreadPublisher` (`setSessionThreadPublisher`): called after commit
  when a session starts, changes status, asks for or receives an approval,
  or answers a steering message (`agent_message`). Installed by the factory
  loop; no-op by default.
- `SessionLeaseListener` (`setSessionLeaseListener`): sessions whose lease a
  heartbeat renewed, after commit.
- `SessionWorkspaceResolver` (`setSessionWorkspaceResolver`): repositories
  and credentials, from Code.
- `SessionCompletionListener` (`setSessionCompletionListener`): called after
  a completion that reported a pushed branch commits. The same transaction
  saves the publication request. The worker retries undelivered requests
  with a one-minute lease. Code opens the pull request through its outbox,
  keyed by session and attempt. `recordSessionPullRequest(tx, …)` runs in Code's outbox
  transaction (exclusive organization lock) and `publishSessionPullRequest`
  after it: the card's payload gains the pull request and the agent posts
  "Opened pull request …" once. "Completed" still moves nothing in delivery.
- `startSession` (domain) for the dispatcher of autonomy policies; it applies
  the same checks as people's starts. `startSessionIn` and
  `sendSessionMessageIn` run the same commands inside a caller's transaction
  that holds the organization lock.

## Live workspaces

Treat the engine as a page controlled by the agent. Give each session its
own host on a separate site (`WORKSPACE_DOMAIN`). Sibling domains of the
platform share cookie authority. The platform and the workspace both allow
only the exact platform origin to frame the entry pages. Use a sandbox with
`allow-forms allow-scripts allow-same-origin` and no top navigation. Always
offer a separate tab with no opener. That works even where embedded cookies
are blocked, and on a plain HTTP evaluation network.

Ask `sessionWorkspace` from the web with the current login. Availability is
personal and lease-dependent, so it cannot be published on a shared session
row. Mint a fresh address for each frame or tab. Only the platform can check
the login cookie. A redirect carries the ticket in a fragment to the platform,
which checks it and posts a single-use entry to the workspace. Its HttpOnly
cookie identifies that login and lease. The machine pairs with the engine
locally. Neither side gets the other's cookies. The database holds grants so
successive requests can reach different API replicas. Each machine must open
a tunnel to **each** replica via `LICTORY_MACHINE_TUNNELS`. A load balancer
alone cannot route a request to the process holding that socket.

The engine is inside the agent's trust boundary. A user with a terminal has
the same access as the agent. Keep repository publishing, network limits,
model credentials and budgets outside. The browser policy records changes
before forwarding them. Terminal use is recorded without keystrokes or
output. A workspace message belongs to the session history and may be
needed on retry. Its attempt already received it through the tunnel, so
exclude it from delivery to that attempt. Keep-open requests expire with
the attempt. Plan sign-in uses a separate socket on the platform and needs
no workspace domain. Its terminal bytes stay out of the session and audit log.
