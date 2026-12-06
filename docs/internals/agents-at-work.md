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
watching the server, developers implementing ready work on a runner), steered
from one place. This document holds the durable rules. Agents, sessions and
runners are specified in [the Factory](factory.md); authority in
[the software factory](software-factory.md#authority-what-text-and-agents-can-never-do).

## The four parts of the product an agent uses

| Part                     | What the agent gets from it                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| **Lictory Work**         | The agreed work: items, approved specifications, readiness, claims, the Definition of Done |
| **Lictory Spaces**       | The team's written knowledge, read through knowledge search and pages                      |
| **Lictory Intelligence** | Models, the organization, project and team context, and the agent's own memory             |
| **Lictory Factory**      | Its identity, sessions, steering threads, runners and the hosted workplace                 |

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
- where it is listed (the project's or team's people, beside its members),
- the default channel its responsibilities report to.

The home must lie inside the agent's scope. Scope, not home, is authority.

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

Memory is not knowledge. What the whole team should know belongs in Spaces
or in Context, which people own and review.

## The briefing

When a session starts, Lictory composes the agent's **briefing** (the
session's `context`, kept apart from the task): its role and home, its
current steering, the compounded Context of the item's (else its home's)
organization, project and team, and its memory, each within a budget, then
what the session is about (the item, the conversation, the trigger). The
session records exactly which steering version, Context versions and notes
it received. The harness receives the task first and the briefing second, as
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

The autonomy policy's dispatcher remains the way implementers take ready
work: a responsibility gives an agent a duty; the policy decides how much of
the delivery loop runs by itself.

## Workplaces

An agent runs in one of two workplaces:

- **On a runner** (`runner` agents): a coding harness (Claude Code, Codex,
  the built-in harness) on a machine the team controls, with a git worktree,
  a shell and brokered repository credentials. For writing code and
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
run only while Lictory Intelligence is enabled for the organization and the
server has a provider, within a step and time budget per session and a
concurrency limit per organization. Turning Intelligence off fails queued
hosted sessions before any content is sent, as it does for Lictory
Intelligence runs.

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
projection, never sent to browsers or runners. It is sent only to the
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
whose scope lies inside listed projects. Runner agents are out of scope:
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

A tool that asks first is listed in the tool set's `toolApproval` for the
AI SDK. The hosted executor records an approval request (the tool and its
input, from `approvalRequest`) before the call, and a denial gives the model
a refusal. The approval's key binds the person's answer to that call and
that exact input, and the tool itself refuses unless that request was
approved, so a loop that skips the step can never call it.

## Failure without AI

Agents, roles, steering, memory and responsibilities are configuration that
stays readable and editable without a model. Without Lictory Intelligence,
hosted agents and their responsibilities say why they cannot run; runner
agents keep running on their runners with their own harness credentials.
