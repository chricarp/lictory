# Project access

A project is **members only** or **open to the organization**
(`project.visibility`: `members`, `organization`). New projects are members
only. The setting is in Project settings → Members and belongs to the
project's administrators.

- **Open to the organization**: every member of the organization reads it.
- **Members only**: the people in `project_member` read it, whatever their
  role in the organization. For everyone else, owners and administrators
  included, it does not exist: no name, key, count, placeholder or gap, and
  its address answers as one that never existed.

Reading is all this decides. What a reader may do comes from the project
role and disciplines, as in [the organization model](organization-model.md).

## One rule, evaluated live

`domain/project-access.ts` has the rule and every form of it: `projectReadable`
for a column that names a project, `rowReadable` for one that may be null (the
organization's own), `agentReadable`, `sessionReadable`, `sharedRowReadable`.
They are conditions of the query that reads the rows. Never read first and
filter afterwards, and never copy who reads a project into another table:
nothing can then fall behind. The one exception is `space_reader`, which
already materializes who reads a space; whatever changes a project's members
refreshes it in the same transaction.

Organization membership is always checked beside the rule (`authorize`): a
person outside the organization reads nothing, member of a project or not.

A refusal is always `not_found`, in the words the operation uses for an
address that never existed. Never "forbidden", never "you are not in this
project".

## Synced rows

The synced queries in `packages/zero/src/queries.ts` join `project` and
`project_member` and apply the same rule.

- `sync_entity` rows name their project; one that concerns two projects (a
  relation) names the second in `other_project_id` and reaches only the
  readers of both.
- The organization's directory row holds the projects open to it. Each
  members-only project has its own row, `projectDirectory:{projectId}`, and
  readers put them together (`joinDirectory`).
- `factory_entity`, `code_entity`, `space_entity` and the channel tables name
  their project where they have one.

Someone who leaves a project loses its rows in the browser with the next
change of the synced query, as Zero removes what a query no longer returns.

### Shared rows

Agents, repositories, pull requests and issues can concern several projects.
Their row says what everyone who gets it may know. What concerns a
members-only project is in `entity_scope` (`key`, `project_id`, `data`), for
that project's readers only, and the client puts it back (`withScopes`).

`scope_key` on the row says who gets it: null, every member; set, only
readers of a project listed under that key. It is set when every project the
entity concerns is members only.

## Named ids

Whatever an operation is asked, by the web, an API or an agent, the ids in its
input pass `withoutHidden` (`domain/named-ids.ts`) first: an id that belongs
to a project hidden from the caller is replaced by one that was never given
out. The operation then answers what it answers for an address that never
existed, without a check of its own, and the answer repeats the id as it was
given. What a person can name otherwise (a branch, a pull request's number, a
key) is resolved by a query with the rule in it.

A table that holds something of a project needs a line there;
`named-ids.test.ts` fails for one without. What an operation _lists_ is not
covered: filter it in its query.

## Agents

An agent acts as its owner, so it reads the projects its owner reads, narrowed
by its scope.

- An agent that works only in members-only projects exists only for their
  readers. One that also works elsewhere is everyone's, and its other projects
  are told to their readers.
- A session belongs to the project of its work item, or to the members-only
  project of the conversation, repository or responsibility it comes from
  (`factory/session-project.ts`). Its readers are the project's. Both the
  person who starts it and the agent's owner must be among them.
- Everyone who reads a session's project reads the session. So its token reads
  no other members-only project, even one its owner is in
  (`readingForSession`), and a note the agent kept there is told only to
  sessions of the same project.
- A saved crew holds only agents known to everyone who knows its lead.
- A connector limited to members-only projects, or to agents that work only
  there, exists only for their readers. Its other limits are told without
  them.
- Work other people read too names such an agent "An agent": a pull request's
  author, reviewer and merger, a link, a waiting write, the item's history and
  the signature on the code host (`code/apart-agents.ts`). Rows are written
  again when a project closes or the agent's projects change. Claims and the
  history of open work keep the name an agent had when everyone knew it.
- An administrator who turns the Factory off, or changes a model connection,
  is held back by the sessions and agents they read. Sessions they don't read
  go back to the queue.
- A blocker in a members-only project does not hold work of another project.

## When a project closes

Rows written while everyone could read the project are completed in the same
transaction (`completeProjectRows`, `projectAgentsOf`, `writeProjectCode`),
and whoever left the organization in the meantime loses the place they still
had in it (`dropDepartedMembers`).

## What is told elsewhere

A message sent somewhere cannot be taken back, so writers ask before they
write.

- **Channels.** What happens in a members-only project is told only in the
  project's own channels (`channelHearsProject`), and those are read by its
  readers. A channel or space of such a project cannot move out of it.
- **Notifications, email, digests, agent events and webhooks** go to people
  who read the project now (`projectReaders`), checked again when they are
  listed or sent (`toldReadable`).
- **Slack.** A channel of a members-only project links only to a private Slack
  channel, and stops when that one opens. What somebody outside the project
  writes there is a guest's.
- **AI.** A prompt about a project carries only what its readers read. An
  earlier chat answer that rests on a project somebody left is withheld from
  them, and returns with the project.
- **Live drafts** close for whoever loses the project.

Text people write stays theirs: a person who names a members-only project in
an open page has told its readers. Pickers offer only what every reader of the
place reads, and a reference the reader cannot resolve is shown as the plain
text it was written as.

## Administration

- The project's administrators manage its members and read its audit entries.
  The organization's audit log leaves out entries of members-only projects the
  reader is not in. An entry records its project; one written before that was
  recorded is found by what it is about, since the log is append-only.
- The last administrator cannot leave or step down before naming another. When
  the last one leaves the organization, its owners become the project's
  administrators, and that is recorded.
- Spend totals include every project; the cost of the ones the reader is not in
  is counted under “No project”.
- An export contains the projects its author reads, and the page says so to
  everyone. It is that person's: nobody else downloads it, nor do they once
  they read less than it holds.
- Project keys, channel names, space addresses and agent handles are unique in
  the organization. One that a hidden project uses is refused as a reserved one
  would be (“This key can't be used”), and a connector's key gets a number.
  This is the one trace there is.
