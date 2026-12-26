# The Factory

The Factory runs coding agents on machines the team controls. It also runs
hosted agents inside Lictory, with the organization’s selected model and no workspace.
Both use the same session history, authority and approvals. The Factory can
be used independently of Work & Spaces or with it on a shared work item.
See [the software factory](software-factory.md) and [parts](parts.md).

## Agents

An **agent** (`agent`) is a named, non-human member of one organization:
a handle unique in the organization (`@forge`, never a member's handle), an
optional icon, an **owner** and a **scope**. Kinds: `runner` (a harness run
on a machine), `hosted` (works in Lictory itself, run by Lictory's worker with
the organization’s selected model; see [hosted sessions](#hosted-sessions)),
`external` (an MCP client with a token bound to the agent) and
`intelligence` (Lictory Intelligence, built in; never created by people). An
owner may move an agent between `runner` and `hosted` while it has no active
session.

The person who creates an agent owns it and is accountable for it. Only the
owner changes it; the owner or an organization administrator archives it.
Agent management, agent tokens and machine credentials are people's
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
  and the machine's assignment carries that version's text as the harness's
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
is a `decision` of the [people who may steer](#who-may-steer) the session,
and an agent principal (including the session's own token) is refused
even when its owner could answer. A session token cannot start a session directly. The
[task tools](#tasks-across-machines) are the only exception.

## Agent sessions

An **agent session** (`agent_session`) is one run of an agent on one task:
the agent, the machine, the person who started it, an optional work item, a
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
channel. Its status follows the state machine `agentSession` in `contracts/state-machines.ts`:

```text
queued → assigned → running ⇄ waiting → completed | failed | canceled
failed | canceled → (retry) → queued
completed → (continue) → a new session; the completed one stays completed
assigned | running | waiting → (lease lost) → queued | failed
assigned | running → (over its work limit) → failed
```

Commands refuse with `requireStep`, the browser offers with `allows`, and
capability descriptions take their state sentences from `rule`. A waiting
session needs a decision, an answer, a message or the results of its tasks.
The machine can return the attempt while a question waits. The session
remains on the person’s list until someone answers. The next attempt
receives that answer and can resume on a different machine.

Interrupt stops the agent's current turn; the agent keeps its work and waits for
the next message (so the session shows as waiting on the person). Only a running
session can be interrupted: a waiting one already waits on a person and has no
turn to stop. Cancel ends the session immediately. A canceled attempt can
no longer write events or publish work. A retry starts the run over from the original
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
an earlier session's branch. A continuation can recover saved work even
when publication failed. If the branch already has an open pull request,
the next push updates it. It is authorized as starting a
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
canceled sessions are retried, not continued, because their claims ended.

A continuation can resume the saved conversation on another machine.
When the coding tool can restore it, it receives only the new task.
Otherwise it gets the quoted context too. A continuation has its own
usage, time limit and requester. After its first save it resumes from its
own conversation.

A queued session that no online machine may take (none reports its agent's
harness, none is online, or the only ones are other people's personal
machines) would wait silently; the work item, the session card and the
project's Agent queue say "No machine" instead, by the claim's own
rule (`waitsForRunner` in `factory/entities.ts`). A dispatched session
queued behind busy machines reads "Queued", and its claim waits with it.

A failed session waits on the person who started it (a policy's session is
requested by the agent's owner): it is in their Waiting on you and on Home for a
week, until they retry it or a later session works on its item.

"Completed" is the agent's claim. It moves nothing in delivery: items reach
done through evidence (merged pull requests, checks, the Definition of
Done), never because a session completed.

A machine needs a repository. If the project has none, the session waits
for one. A repository known only by URL lets the agent prepare a patch.
A linked code host can supply a credential to publish a branch.

### Limits

For agents that work on machines, the owner sets a work limit per session
and the number of sessions the agent may work on at once. Hosted sessions keep their own budgets
([hosted sessions](#hosted-sessions)).

- **Work limit.** A session works while it is assigned or running; time
  waiting on a person and time in the queue do not count. `updateSession`
  (`factory/store.ts`) keeps the clock with every status change:
  `working_since` starts a stretch, and leaving the working states adds it
  to `worked_seconds`. Time spent on earlier attempts counts (a machine lost
  mid-session does not reset it). Machine recovery enforces the limit.
- **Sessions at once.** The machine claim skips the queued sessions of an agent
  already working its limit (assigned or running, on every machine
  together), whoever started them: a person, a mention, a responsibility or
  the dispatcher. They wait in the queue; nothing fails. Claims of one
  agent's sessions lock the agent row and count again, so machines claiming
  at once never exceed it. The dispatcher reserves no item for an implementer
  whose queued and working sessions already reach its limit
  (`spareSessions` on the claims port), so the item goes to another
  implementer or waits unclaimed. A follow-up for an agent at its limit
  waits for a later run without using a round; one dispatcher run's
  follow-ups and reservations share the count. A dispatched session held
  in the queue by the limit keeps its claim like one waiting for a machine.
  A session started while its agent is at the limit says so in its log
  ("Forge works at most 3 sessions at once and is at that limit, so this
  one starts when one of them ends."); a continuation counts like any
  other session.

### Approval requests

A machine raises an approval request (`approval_request`: a request id, a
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

Whoever [may steer](#who-may-steer) the session decides. A coding
agent can also use `askPerson` with its session token. Lictory owns that
request, so the machine cannot withdraw it. The answer reaches the agent as
a message and never grants permission. Hosted agents use `ask_person`.

### The event log

`agent_session_event` is the session's append-only log, keyed by session and
sequence: messages, reasoning, tool calls and results, commands, file
changes, approval requests and answers, status changes, errors and the
summary. Machines write most events; the server writes people's messages,
approval answers and status changes. The machine reports events in order.
People's steering inputs (`agent_session_input`) are a
separate table the machine reads after a cursor; they never travel through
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
`factory_entity` (agents, machines, session summaries with their pending
approval requests) in the same transaction. It never writes `sync_entity`.

Browsers read `factory_entity` and `agent_session_event` through Zero
(publication migration `*_factory_zero_publication.sql`), authorized by
organization membership. Projections are built only by
`factory/entities.ts`, which never includes credential hashes, lease tokens,
steering inputs or memory notes; the domain tables stay out of the publication. Every
member of the organization sees the organization's agents, machines and
sessions: the Factory is the team's shared view of what agents are doing.
Queries are windowed: the most recent 200 sessions, and the latest events of
one session (the transcript widens the window on request).

## Machines

`lictory-machine` connects outbound to `/api/machine/v1`. Its one-time
registration token belongs to the organization and, for a personal machine,
the member who requested it. Exchange checks current membership and consumes
the token atomically. The returned credential authenticates one machine.
The `runner` table holds both machine rows (protocol 2 with a report) and a
credentialless row for each organization that uses hosted agents.

- **A session is the work, an attempt is one machine working on it**
  (`session_attempt`). The lease belongs to the attempt. Its generation
  distinguishes successive leases and their event and input sequences.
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
  When a machine is lost, its open questions remain answerable. A replacement
  gets the answers as context and must ask again for any permission granted
  while the machine was away.
- **Work the code host does not take is kept here** (`session_work`), and the
  next attempt starts from it. Publishing it again needs no agent and no
  model. Activity offers **Publish again** from the projected decision
  about the last completed attempt, unless a continuation has taken over.
  The command checks it again under
  lock. Conversations and files are encrypted with the organization's key.
  A continuation may inherit its direct parent's conversation only for the
  same agent, repository, branch, task and access. Check personal connections
  all the way up the chain. An earlier conversation can be inside a later
  one, even after a switch to an organization connection. If the owner
  cannot be determined, begin a new conversation.
- **Lock order**: organization (shared), work item and claim, session, agent,
  attempt, machine. Heartbeats, quarantine and revocation lock attempts in
  session order before locking the machine. Quarantine and revocation exclude
  new assignments and readoptions while taking those locks.
- **A claim looks without locks and tries each session by itself.** One
  transaction over the whole queue would hold the machine's row, and its
  heartbeat, as long as the queue is. Sessions which wait for the same
  reason are asked about once and get it together. A claim looks at a few
  places and sessions, and the machine's next one goes on behind them, so
  blocked sessions never hide one that can run. Where it stopped is only in
  the process's memory: another process starts at the top. Whatever a claim
  read while it looked, it checks again under the session's lock.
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
Crew bundles and patches expire with their session, even after their remote
refs are gone. A live continuation or pending publication keeps them longer. A bundle that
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
requires entering its value again. Personal machines receive neither setup
nor agent secrets unless a project administrator explicitly permits them
for the whole project. Apply the same rule to crash recovery.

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
budget and its own model, and is named after what it does, never after the
model. Native subagents belong to the coding tool.

### A person's model, words and files

Without a choice, a session resolves its model from the agent at every claim,
so a change to the agent takes effect. A person's choice is stored on the
session instead, with the coding tool it needs, and passes to the sessions that
retry or continue it. `chosen-model.ts` is the one place that checks it: once
for the person who chooses, and again at each claim, because the connection can
have been removed since. There is no fallback. A session that quietly ran on
another model would spend someone else's money and mislead the reviewer.

The model of a running session cannot change. Its gateway key is issued for one
attempt and one model, so a change would need a new attempt behind the person's
back. They can choose again when the finished session continues.

Files are private to the person who uploaded them until they are sent with a
message. After that they belong to the session and the ones that follow it. A
machine asks for each file with its lease; the file goes outside the checkout so
that it cannot be committed. The words refer to files by link only, never with
their contents.

All of them share the session’s authority, sandbox, clock and one machine
slot. A question pauses work only when nobody else is working. There is no
isolation between their credentials. Each gateway key limits the attempt,
model and budget. A personal connection or a plan sign-in requires the whole
crew to have one owner. A narrower agent cannot join a session that can edit.

An isolated worktree starts from a commit. Its drafts need their own
checkpoints alongside the main one, restored before the engine starts.
A candidate’s checks describe that solution. Only checks run again in the
lead’s checkout count as evidence for the final change. The lead’s own solution
is the session’s saved change; what people chose last is known from the prompt
of the session it started, which names the commit.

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
item. Completing a task supplies a branch. The lead’s pull request can
supply evidence for both items if its history includes the task or if
every path the task changed has the same object and mode in the lead’s
commit. The usual Definition of Done still applies.

The root keeps the limits in effect at its start. Retries spend from the
same allowance. Concurrent attempts reserve working time before dispatch
and release the unused part when they end. Open tasks leave the lead
enough time for a turn to merge their results. The gateway still charges
each agent and enforces the usual budgets.

Register a wait for a fixed set of children when the lead asks to wait
or ends its turn with tasks open. Parking releases the lease and checks
those children again. A worker checks parked waits after a child ends or a
deadline passes. Both paths consume the wait under the same session lock.
A notification alone would lose a child that finished during the save.

Detach expired checkpoint generations before asking the host to remove
them. A retry can create newer refs while the host is away. Collect only
the detached generations, including their member refs.

## Hosted sessions

A hosted agent's session runs in Lictory: no machine, harness, shell, files
or repository. The worker's `hosted-agents` job (several loops per worker,
`WORKER_HOSTED_AGENTS`; woken by the Factory's notifications) drives it
using a lease on the session. Both workplaces use the same event log,
approval requests, interrupt, cancel, retry, cards and notifications.
Code: `packages/core/src/factory/hosted/`.

- **Claims are exclusive.** Only a hosted worker takes a hosted session,
  and only before a machine has started work. Hosted sessions never
  receive a repository, branch or machine credential.
- **Model access.** A hosted session runs on the organization’s selected model; without a
  usable one, starting is refused (`ai_unavailable`) and a session taken
  anyway fails before anything is sent.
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
- **Prompt.** The agent principles for a workplace with no shell, then the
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
machines.

## The factory loop

The Factory installs the implementations of the boundaries Claims and
Channels left open (`factory/loop.ts`, `installFactoryLoop`, called at
process start by the API and the worker, which both reach every port), so
a team meets one loop: talk to an agent in a channel, it works on a machine,
it reports and asks in the thread, a person steers or approves there, and
claimed work moves by evidence.

| Port                        | Owner    | Factory's implementation                                                                                                                                                                                                                                                                               |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AgentDirectory` (claims)   | Claims   | The organization's machine and external agents, not archived; agents on machines are dispatchable, and runnable while an online machine may take their sessions (`runnerCanRun`, with the agent's default machine).                                                                                    |
| `AgentSessionLauncher`      | Claims   | `startSession` as the agent's owner, outside any transaction. The session id derives from the claim id (`stableId("claim-session", claimId)`), so a second launch of one reservation returns the first session; it never claims again. Refusals that retrying cannot fix are not retryable.            |
| `SessionResumer`            | Claims   | In the claims transaction: announces a question (`question_asked`), tells the session an answer (`question_resolved`, with the discussion's replies quoted as untrusted data) or an ended claim (`claim_ended`), each once per key; a claim that ends before a machine started its session cancels it. |
| `AgentDirectory` (channels) | Channels | Agents by id and handle prefix; the acting agent of a call whose token is bound to an agent (an external agent's token or a session's); `mentioned` and `replied` (below).                                                                                                                             |
| `SessionThreadPublisher`    | Factory  | Writes the session's cards and the agent's replies into its thread, then lets the claim follow a session that ended.                                                                                                                                                                                   |
| `SessionLeaseListener`      | Factory  | After every heartbeat, renews the claims of the sessions whose lease the machine renewed (`renewSessionClaims`, at most every five minutes per claim).                                                                                                                                                 |
| `SessionWorkspaceResolver`  | Code     | Installed by the code loop (`installCodeLoop`, [code hosts](code-hosts.md#the-code-loop)): the item's project's repository with a credential for it. Without a code host, a session works in the repository it states or an empty workspace through Lictory's tools.                                   |
| `SessionCompletionListener` | Code     | Installed by the code loop: a session that completed after pushing its branch becomes a code pull request, recorded on the session (`pull_request_id/url`) and announced in its thread.                                                                                                                |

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
token, no Litto) starts a session for each machine agent mentioned (at most
three) that the person may use: its owner, or anyone for a shared agent.
The session is requested by that person and acts as the owner. Its task
(`prompt`) is the message (mentions as `@handle`), in the person's words
only. Lictory's **context** (`context`) is stored apart: where it was asked
(the channel by name, never raw identifiers) and, in public channels only,
the earlier thread quoted between delimiters as information, never
instruction; private conversations are not copied into a session every
member can read in the Factory. The harness receives the task, then the
context (after the agent's [briefing](#role-home-steering-and-memory)); the transcript shows the task as the person's message and the
context as a folded "What Forge was told" event (`context`), so no text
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
author wrote it themselves and [may steer](#who-may-steer) the session.
Every other reply stays conversation and never reaches the agent.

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
  reply from someone who may steer it is that
  message;
- an **approval card** per request, where it was asked, so the thread reads
  in order. It is one line naming the request. While it is pending and the
  browser can read the session, the session's card holds the request (what
  is asked, where, the evidence, then Approve and Deny for whoever may
  steer it), and the line says where to answer instead of repeating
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

## Who may steer

Two rules, and `sessions.ts` holds both. **Steering** (messages, answers,
interrupting, the live workspace) is for the members of the session's project,
its requester, the agent's owner and organization administrators (`canSteer`).
**Answering for it** (retry, publish) stays with the requester and the owner,
who also get its "Waiting on you"; administrators may cancel (`answersFor`).
An agent that steers another agent's session is held to the narrow rule.

An agent acts with its owner's access, so steering it borrows that access. The
owner of a **shared** agent has agreed to this. A private agent has not been
shared with anybody: from the moment a colleague steers its session, the
session reaches its project and nothing else (`projectScope`, for hosted tools
and session tokens alike). `steered_by` names everyone who did, which
also keeps them from approving the agent's change.

## Live workspaces

The page belongs to Lictory and only its data comes from the sandbox. The API
serves the engine's web client as static files below `/_workspace/app/`, and
each session's page and data below `/_workspace/<session>/`
(`workspaces/client.ts`, `server.ts`). The client comes out of the engine image
that machines run, in a stage of the Dockerfile or with
`bun run workspace:client` in a checkout. It speaks one version of the engine's
interface, so a machine with another version is told to update instead.

This makes the tunnel the trust boundary. The agent can write every byte that
comes out of it, and those bytes share Lictory's origin:

- Nothing from the tunnel may run. Every answer carries a sandboxing policy
  without scripts and without an origin, `nosniff`, and a content type that is
  no script or stylesheet. Requests that a browser makes for a script, worker
  or stylesheet are refused. HTML the agent wrote is therefore shown without
  its scripts.
- The page itself runs scripts only from `/_workspace/app/`, and may only
  connect to its own session. A hole in the client reaches neither Lictory's
  API nor another session.
- No cookie and no authorization of Lictory's enters the tunnel, and no
  `Set-Cookie` leaves it. The machine pairs with the engine locally.
- The client's storage is kept per tab and session (`brand/boot.js` in the
  engine's repository), away from Lictory's own. Signing out clears it.

The sign-in cookie says who asks. `access.ts` decides on every request, and
again each second for whatever stays open: a person who signs out, leaves the
project or loses the machine's lease loses the stream too. Writes and
WebSockets need Lictory's own `Origin`. Each machine must open a tunnel to
**each** API replica via `LICTORY_MACHINE_TUNNELS`. A load balancer alone
cannot route a request to the process holding that socket.

**Terminal access** is a permission of a project's member
(`project_member.terminal_access`); administrators always have it. A terminal
is the agent's own power without its record, so who may only talk to the agent
does not get one. Lictory refuses every terminal call, and every write below
`.git` since a hook there is a shell too. The engine is paired without its
terminal scope as well, which also hides the terminal in the client. Changing
the permission resets the person's streams.

The engine is inside the agent's trust boundary. A person with a terminal has
the same access as the agent. Keep repository publishing, network limits,
model credentials and budgets outside. The browser policy (`policy.ts`) records
changes before forwarding them. Terminal use is recorded without keystrokes or
output. A workspace message belongs to the session history and may be
needed on retry. Its attempt already received it through the tunnel, so
exclude it from delivery to that attempt. Keep-open requests expire with
the attempt. Plan sign-in uses a separate socket. Its terminal bytes stay out
of the session and audit log.
