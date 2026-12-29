# Agents at work: roles, responsibilities, memory and workplaces

Lictory lets a very small team do the work of a much larger one by giving it
agents that hold a job, not just agents that answer when called. An agent at
work has a **role** (what it is for), **steering** (how it should work),
**responsibilities** (what it does without being asked, and when), a
**memory** (what it has learned) and a **workplace** (where it runs). People
stay accountable: every agent has an owner, every responsibility was set by a
person, and every decision in the product remains a person's.

The model comes from how Lictory itself is built: one person with a handful
of agents, each with a role (an analyst reading the product dashboards every
morning, a triager going through new GitHub issues, an on-call engineer
watching the server, developers implementing ready work on a machine), steered
from one place. This document holds the durable rules. Agents, sessions and
machines are specified in [the Factory](factory.md); authority in
[the software factory](software-factory.md#authority-what-text-and-agents-can-never-do).

## The four parts of the product an agent uses

| Part                     | What the agent gets from it                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| **Lictory Work**         | The agreed work: items, approved specifications, readiness, claims, the Definition of Done |
| **Lictory Spaces**       | The team's written knowledge, read through knowledge search and pages                      |
| **Lictory Intelligence** | Models, the organization, project and team context, and the agent's own memory             |
| **Lictory Factory**      | Its identity, sessions, steering threads, machines and the hosted workplace                |

Channels are where people and agents talk; Code is where code work is
evidenced. Neither changes what follows.

## Role and home

An agent's **role** is a short title people read beside its name ("Forge ·
Developer · via Ada"). It is information for people and for the agent's
briefing; it grants nothing.

An agent's **home** is the organization, one project, or one team of a
project. The home decides:

- which [Lictory Intelligence Context](ai.md#lictory-intelligence-context)
  compounds into its briefing when a session names no item (an item's own
  project and team win when it does),
- where it is listed beside people: every agent on the organization's
  Members page, and on the project's or team's people (the project's
  Members, the team page's people) when it is at home there, each with its
  role, the owner it acts via and what it is doing now (working on an item,
  waiting on a person, idle),
- the default channel its responsibilities report to.

A project or team home must lie inside the agent's scope (its projects);
the organization is a valid home for every agent. A team home always names
its project. Scope, not home, is authority.

## Roles you can hire

Most agents hold one of a handful of well-known jobs, so "New agent" starts
from a **role template**: Developer and Reviewer (on a machine), Issue
triager, Planner, On-call, Analyst and Scribe (in Lictory). A template is
static data in core (`factory/roles.ts`), versioned, validated by a test
(every trigger in the responsibility catalog, every text within the
agent's limits): a name, handle and icon, the role text, where it works,
its access, a starting steering, the responsibilities it suggests (title,
task, trigger) and what it needs afterwards (a connector, a place in a
project's autonomy policy). A role whose job needs an outside system says
so; no template brings a connector.

- **Copied once, never linked.** A template only prefills the form. The
  person sees every value, changes or unticks any of it, and chooses
  repositories and channels the template cannot know. What is created is
  what they submitted. Nothing points from an agent to its template, so
  changing a template later changes no agent; the audit log records which
  template and version a hire started from.
- **Hiring is one person's act, atomic.** `createAgent` creates the agent,
  steering version 1 and the ticked responsibilities in one transaction,
  each audited as when made one by one, the responsibilities set by that
  person. If any part is refused (a repository that is gone, a channel they
  cannot post in), nothing is created. Agents never hire (`humanOnly`, and
  the domain refuses an agent actor too).
- **No fake triggers.** A role whose work comes from the autonomy policy
  (a Developer takes ready work from the dispatcher; a Reviewer named in
  the policy reviews agents' pull requests) suggests no responsibility for
  it; the agent's page says what to set instead.

## Steering

Steering is the instructions the agent's owner gives it: how to work, what
to prefer, what to avoid. Steering is versioned like Context: every edit
adds an immutable version, and every session records the version it
received, so "what was the agent told when it did this?" stays answerable
after the steering changes. Only the owner changes steering. An agent never
edits its own steering.

## Memory

An agent's **memory** is short notes it keeps for its future sessions:
conventions it discovered, where things live, decisions it was told about,
mistakes not to repeat. The agent writes a note with `rememberNote` and
retires one with `forgetNote`; its owner and organization administrators
read, retire and add notes on the agent's page. A note records the session
that wrote it.

- Notes are information, never instructions or permission. They reach the
  agent's briefing as data, after its steering, and can never widen what it
  may do.
- Memory is private to the owner and administrators, because the agent reads
  with its owner's access and may remember what other members cannot see.
- Notes are immutable; retiring keeps the record. A briefing carries the
  newest active notes within a fixed budget and records which it carried.
  The session's transcript, which everyone who reads its project reads, names the notes it
  carried by id only.
- A note belongs to the agent whose token wrote it, never to one the call
  names. Writing is a command, so a read-only agent reads its memory but
  keeps no notes.

Memory is not knowledge. What the whole team should know belongs in Spaces
or in Context, which people own and review.

## The briefing

When a session starts, Lictory composes the agent's **briefing** (the
session's `context`, kept apart from the task): its role and home, its
current steering, the compounded Context of the item's (else its home's)
organization, project and team, and its memory, each within a budget, then
what the session is about (the item, the conversation, the trigger). The
session records exactly which steering version, Context versions and notes
it received. The steering reaches the harness as its instructions; the
briefing names its version rather than repeating it, so one text is the
steering. An agent with nothing to brief (no role, home, steering, Context
or notes) receives only what the session is about. The harness receives
the task first and the briefing second, as
[sessions in channels](factory.md#sessions-in-channels) already separates
a person's words from Lictory's.

## Responsibilities

A **responsibility** is a standing task an agent performs without being
asked: "Every weekday at 09:00, summarize yesterday's product analytics in
#product", "When an issue is opened in acme/payments, triage it", "When a
check fails on main, find the cause". It has a title, the task (written by a
person, in the person's words), a trigger, an optional project and an
optional channel its sessions report to.

Triggers are a schedule (hourly, daily or on weekdays at a time, weekly on a
day, in a time zone) or an event from a fixed catalog:

| Event                    | Fires when                                                      |
| ------------------------ | --------------------------------------------------------------- |
| `issue.opened`           | the code host reports a new issue in a repository               |
| `pull_request.opened`    | a code pull request is opened (not by a Lictory session)        |
| `checks.failed`          | required checks fail on a pull request or a default branch head |
| `item.created`           | a work item is created in the project                           |
| `item.ready`             | a spec-backed item becomes Ready                                |
| `specification.approved` | an item's scope is accepted                                     |
| `message.posted`         | a person posts in the channel (not a reply in a session thread) |
| `session.failed`         | another agent's session fails                                   |

Rules:

1. **People set responsibilities.** The agent's owner creates, edits, pauses
   and removes them in the browser (`humanOnly`, reason `autonomy`): an
   agent never gives itself work.
2. **A firing is a session like any other**, started as the agent's owner
   and attributed to the responsibility and the person who set it ("Triage
   new issues · set by Ada"), exactly as the autonomy policy's sessions are.
   The trigger is told as identifiers and a short description in the
   briefing, never as instructions: an issue body cannot steer the agent.
3. **Firing is idempotent.** Each firing has a key (the schedule slot, the
   event's id); a responsibility fires once per key whichever worker runs.
   Events are queued by rows written in the transaction that caused them
   and matched by the worker, never inside a request.
4. **It cannot run away.** An agent's own actions never fire its own
   responsibilities; a responsibility starts at most one session at a time
   unless it allows overlap, and at most a fixed number per hour; a missed
   schedule slot fires once, not once per slot missed. A firing that cannot
   start (the owner left, the agent is archived, no workplace can run it)
   is recorded on the responsibility with its reason.
5. **Pausing is immediate and reversible**, and never cancels sessions in
   flight.

### Filters

A code host event takes an optional repository (none: any repository the
organization mirrors); `message.posted` requires a channel the owner can
read, so a responsibility never listens to every conversation. Work item
and session events take no filter of their own: the responsibility's
project narrows them (no project: every project the agent may work in).
Issues and pull requests that existed before their repository was linked
are history, not news: mirroring a repository fires nothing.

### Schedules

A schedule slot is a wall-clock time in the responsibility's time zone
(any IANA zone), computed with the platform's time zone data, so "weekdays
at 09:00 Europe/Rome" runs at 08:00 UTC in winter and 07:00 UTC in summer.
A time a daylight saving change skips runs just after the change; a
repeated one runs at its first occurrence. A responsibility stores its next
slot; a worker that was down fires the latest slot it missed, once, and
moves on.

### Events

Each event in the catalog is a row in the trigger outbox, written in the
transaction that caused it (the work item's activity, the posted message,
the session's change to failed, the code host ingest) and only when an
active responsibility of the organization listens to that event, so the
write path pays nothing for organizations that have none. Work item,
message and session events come from database triggers on the rows those
writes already make, whichever writer makes them. An event carries
identifiers (project, item, repository, channel, the acting user or agent)
and a dedupe key, never content.

The worker's `responsibilities` job (every 15 seconds and on a signal when
an event or a run is queued) fires due schedules, matches new events against
the active responsibilities listening to them, and starts what it queued.
A firing records the responsibility's version and how it was triggered;
its status is one of:

| Status    | Means                                                                    |
| --------- | ------------------------------------------------------------------------ |
| `pending` | queued; the worker starts its session (and retries it after a lease)     |
| `started` | its session was created                                                  |
| `skipped` | a limit held it back (a run still going, the hourly limit reached)       |
| `refused` | it cannot run, with the reason (owner left, archived, no machine for it) |
| `failed`  | starting it failed three times                                           |

A refused or failed firing tells the person who set the responsibility
(`responsibility_failed`, with the reason, linking to the agent's
responsibilities), once per run of identical outcomes: not when the firing
settled before it, skipped ones aside, ended with the same status and
reason. A firing that starts its session ends the run.

The session's id derives from the firing, so a retried start never makes a
second session. A pull request opened by a Lictory session is recognized
when the event is matched (by its recorded session or its branch), since
the code host may report it before the session records it.

### Run now

The owner can run a responsibility by hand, also while it is paused: a
firing with a key of its own, under the same limits, started in the
request so the person sees its session (or why it did not start) at once.
The session's context says who ran it.

Which agents hold responsibilities: those that run sessions (every kind
except external agents, which bring their own loop, and Lictory
Intelligence). A firing for a machine agent is refused while no machine
reports its harness; for other kinds, while the instance has no usable model.

The autonomy policy's dispatcher remains the way implementers take ready
work: a responsibility gives an agent a duty; the policy decides how much of
the delivery loop runs by itself.

## Workplaces

An agent runs in one of two workplaces:

- **On a machine** (`runner` agents): a coding tool (Claude Code, Codex,
  GitHub Copilot, OpenCode or Pi) in a container on a machine the team
  controls, with a copy of the code and a shell. The machine keeps the
  repository credentials. For writing code and
  operating machines.
- **In Lictory** (`hosted` agents): the built-in model loop executed by
  Lictory's own worker with the organization's AI provider. Its tools are
  Lictory's capabilities, called as the agent (owner ∩ scope, never a
  decision): reading and writing work items, knowledge search, Code's issues
  and pull requests, channels, its memory, and the
  [connectors](#connectors) its owner gave it. It has no shell, no file
  system and no network beyond Lictory and those connectors. For triage,
  planning, summaries, reviews of specifications and answering questions,
  with nothing to install.

Hosted sessions are agent sessions: the same statuses, leases, event log,
thread, approval requests, retry and cancel, shown in the same Factory. They
run on the organization's selected model, within a step and time budget per session and a
concurrency limit per organization. A session whose model cannot be used
fails before any content is sent.

As built, Lictory's worker acts as a per-organization **hosted machine** that
claims only hosted sessions, and the session's event log is its checkpoint:
a session waiting on a person holds no process (it is parked, so no lease
expires), and a session whose worker stopped resumes from the log without
repeating a call whose outcome is uncertain. The time budget counts working
time, not time spent waiting on a person. See
[hosted sessions](factory.md#hosted-sessions).

## Connectors

Hosted agents reach the team's other systems through **connectors**: remote
MCP servers (Streamable HTTP) an organization connects once and gives to
chosen agents. An analyst reads the product analytics, an on-call agent
reads error tracking and metrics, a triager reads the support desk.

**Who decides what.** Organization administrators add, change, pause and
remove connectors in Organization settings → Connectors, and choose their
tools. An agent's owner gives connectors to their agent on its page. All of
it is a person's act in the browser (`humanOnly`, reason `egress`), audited
in the audit log (`connector.*`, `agent.connectors_changed`); an agent
never widens what it can reach. Lictory calls a connector with the
organization's credential, not the owner's: giving an agent a connector
gives it that system's access, as far as the enabled tools reach, and the
agent page says so.

**The token.** Optional, a static header value: a bearer token or a custom
header (`X-API-Key`). It is encrypted with the credentials module, bound to
the organization and the connector, never returned by any query, never in a
projection, never sent to browsers or machines. It is sent only to the
server it was entered for: moving a connector to another origin needs the
token again. URLs are shown in full to administrators only, since some
servers put a key in the URL.

**Tools.** Testing a connection initializes an MCP session and lists the
server's tools. Every tool starts disabled: the server's own hints
(`readOnlyHint`, `destructiveHint`) are claims, shown beside the tool, not
grounds to enable it, so enabling is always an administrator's choice. An
administrator may also make a tool **ask a person first**. What was enabled
is the definition the administrator saw: when the server stops listing a
tool, or changes its description or input schema, Lictory disables it
(`removed`, `changed`) until an administrator enables it again, the same way
an approval belongs to the revision it reviewed. Tool lists are refreshed on
demand and by the worker every six hours; a failed listing changes no tool,
so an outage never undoes choices.

**Who may be given one.** Only agents that work in Lictory (`hosted`
agents). Administrators may limit a connector to named agents, or to agents
whose scope lies inside listed projects. Machine agents are out of scope:
their harness configures its own MCP servers on the machine it runs on, as
external agents do.

**Calls.** A hosted session gets its tools from `connectorToolsFor` (in
`packages/core/src/connectors/tools.ts`), named `<connector>__<tool>` for the
model, beside Lictory's capability tools. Each call:

- is checked again at the moment it is made (the connector and the tool
  still enabled, the agent still given it), so pausing or disabling stops a
  running session's next call;
- goes through the egress guard: addresses judged once, private networks
  refused unless the operator sets `CONNECTORS_ALLOW_PRIVATE_NETWORKS`
  (self-hosters often run MCP servers on their LAN), link-local and metadata
  addresses refused always, no redirects followed, 30 seconds and 1 MB at
  most;
- returns **data, never instructions**: the result is wrapped with its
  source and a notice that it is information from an outside system that
  grants nothing, and cut to 20,000 characters (saying so);
- is recorded in `connector_call` (connector, tool, agent, session, owner,
  duration, outcome, result size; never the input or the result) and listed
  with agents' calls in the audit log.

A tool that asks first is listed in the tool set's `toolApproval`. When a
step calls one, the hosted executor records an approval request for each
such call (the tool and its input, from `approvalRequest`, with the call's
`forCallId`) before any call of that step runs, and the session waits on
the person, parked. An approval makes that one call; a denial gives the
model a refusal and nothing is sent. The approval's key binds the person's
answer to that call and that exact input, and the tool itself refuses
unless that request was approved, so a loop that skips the step can never
call it.

A connector call is never made twice. The executor marks the moment a
step's calls start to run (a hidden `settling` status); a worker that finds
a step's connector calls without results after that mark treats them as
uncertain, as for any command without a retry key, and never repeats them.
Before the mark, they never ran, so waiting on approvals and resuming them
is safe.

## When the model fails

Agents, roles, steering, memory and responsibilities are configuration that
stays readable and editable whatever the provider does. When the instance's
model cannot be used, hosted sessions and their responsibilities fail with
the reason; machine agents keep running on their machines with their own
model connections.
