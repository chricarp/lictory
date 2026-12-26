# Parts

An organization uses one or both **parts** of Lictory:

- **Work & Spaces** (`work`): proposals, specifications, reviews, planning,
  Spaces, Channels, direct messages and Litto.
- **Factory** (`factory`): tasks for agents, agents, machines, code changes
  and automation.

Each part is complete alone and at least one is on. Both use the same
projects, members, boards and work items, so switching a part never moves data. An
organization administrator chooses, in the browser
(`setOrganizationParts`). `organization_parts` holds the choice; no row means
both are on. The vocabulary is in `packages/core/src/contracts/parts.ts`.

## Where a part is enforced

The interface leaves out what is off, but the server decides. Each door has
one place that asks:

| Door                                   | Asks                                            | When the part is off                 |
| -------------------------------------- | ----------------------------------------------- | ------------------------------------ |
| Capabilities (browser, MCP, Litto)     | `part` on the capability, in `invoke`           | Refused with the kind `part_off`     |
| Workspace commands, Zero mutators      | `commandPart`, in `applyMutation`               | Refused the same way                 |
| Writers with their own transaction     | `authorize(tx, user, organization, part)`       | Refused the same way                 |
| Synchronized queries                   | `queryParts` (`apps/api/src/zero/server.ts`)    | No rows, no error                    |
| Background work across organizations   | `partOn(organizationId, part)` in its query     | Not selected; it waits               |
| Notices, their emails and agent events | `partOfKind`, when they are fanned out and read | Not written; earlier ones are hidden |

- `invoke` is not enough by itself: mutators, runners, webhooks and the
  worker do not pass through it. The transaction that writes asks again, so
  a request that raced the switch is refused too.
- `authorize` reads the parts with the membership, in one statement. Do not
  add a query for them on the write path.
- Synchronized queries answer empty because a page may still be asking when
  the part goes off. A query does not compile until `queryParts` names its
  part, or `null` when both use it. The shared organization and item queries
  also filter rows that belong to only one part.
- An agent works in one organization, so its tools, its instructions and its
  prompts leave out what is off. A person's token spans organizations: it
  lists every tool and gets the refusal, which says where to turn the part on.

## A task is a work item

A Factory task is one plain work item and the agent session that works on it
(`startTask`), written in one transaction. The item starts in progress and
belongs to the person who asked, so it is on the board and an autonomy
policy does not also dispatch it. There is no second kind of task, which is
why turning Work & Spaces on later shows every task as ordinary work.

With Work & Spaces off, work needs no specification, readiness check or
discipline: every member shapes it and reviews it. Items that were specified
before are held back by nothing.

A failed or canceled session leaves its item in progress, to retry. Sending
work back (`sendBackTask`) reaches the same agent on the same item, branch
and pull request. The merge completes the item through its
[Definition of Done](claims.md). When the code host has reported no checks, only a
person can merge, and the audit log records it.

## Turning a part off

Turning a part off deletes nothing. The Factory goes off only when no agent
session is queued, working or waiting.

What was waiting goes on when the part is on again: queued runs, schedules,
Slack backfills. What happens while a part is off is not caught up: a
responsibility does not fire for an event it missed, Slack messages sent
meanwhile are acknowledged and dropped, and nobody is told later. Code hosts
stay mirrored while the Factory is off, because a gap in the mirror could not
be repaired; a merge from that time completes its item once the Factory is
back.

## Traps

- **Stored state is not current state.** With Work & Spaces off, items keep
  their specification, readiness and channel. Code that reads those rows
  must ask for the parts first, or a Factory-only agent is told about a
  specification nobody can open.
- **Empty is not absent.** A synchronized query of a part that is off
  returns no rows. Never conclude from it that something was deleted.
- **An open page follows late.** zero-cache asks for queries again when the
  page reconnects and at its retransform interval, not when the parts
  change. A page that needs the rows at once has to reconnect.
- **New capabilities need a part.** The parts test also lists the capabilities
  that both parts use. Add one there only if it works with either part off.
- **New kinds need a part.** A new command, notice or agent event that says
  nothing belongs to both parts and stays available in each.
