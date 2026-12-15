# Saved views

A saved view is a name for an item list's query: the filters, sort,
grouping and archived toggle that the project's **All items** list already
keeps in its URL (`status=started&assignee=unassigned&sort=priority`). It
belongs to one project and to the person who saved it, and is either
personal or shared with the project. Nothing else is stored: no columns, no
folders, no subscriptions, no per-person defaults.

## Model and commands

`saved_view` (`packages/core/src/db/saved-view-schema.ts`) holds the
organization, project, owner, name (1–80 characters), query (up to 2,000
characters) and `shared`. It is written by four ordinary commands through
`applyMutation` (`packages/core/src/domain/saved-views.ts`), under the
organization lock with membership checked in the transaction:

| Command         | Who                                                              |
| --------------- | ---------------------------------------------------------------- |
| `saveView`      | Any member, in an active project. The view starts personal.      |
| `renameView`    | A personal view's author; for a shared view, a list curator.     |
| `setViewShared` | A list curator: sharing needs the author, unsharing any curator. |
| `deleteView`    | A personal view's author; for a shared view, a list curator.     |

A **list curator** (`canCurateProjectLists`) is a project administrator or
a member whose discipline changes item properties in the project: the same
people who manage the context pages the project's lists show. Unsharing
returns a view to its author as a personal view, and only the author can
share it again. A shared view whose author has left the organization cannot
be unshared (it would reach nobody); it is deleted instead. Deleting an
account deletes its personal views and keeps its shared ones. Views of an
archived project change only after it is restored.

Every read is scoped to the organization of the verified session, and
another person's personal view answers like a missing one, so an id from
another organization or another person reveals nothing. Changes to shared
views (sharing, unsharing, renaming and deleting them) are recorded in the
configuration audit with the previous values.

## Synchronization

`saved_view` is in the `lictory_zero` publication itself; there is no
`sync_entity` row. The `savedViews` query
(`packages/zero/src/queries.ts`) returns the rows of the organization whose
owner is the current user or that are shared, and requires the user's
organization membership, so a personal view never reaches anyone else and
removing a member removes the rows from their subscriptions. The payload is a
name and a query string; nothing in it is a credential. Commands wait for
the server; nothing is predicted.

## The query is data

The browser opens a view by navigating to All items with the stored query
and `view=<id>`. The query is read by the list's own URL reader
(`lib/list-params.ts` through `lib/saved-view-query.ts`): parameters the list
does not know, values it no longer accepts and type, team, label and
milestone ids the project no longer has are dropped. It is never evaluated
as anything else, and the path is always the project's item list.

Opening a view is a navigation, so Back returns to the filters before it;
changing a filter replaces the history entry, like any filter change on the
list. While the filters differ from the open view, the header marks it
"Modified" and offers Reset (back to the view's filters) and "Save view"
(a new view; a view's stored query never changes). "Save view" also appears
on an unnamed list that differs from the default. The open view's menu
renames, shares or stops sharing, and deletes it (with a confirmation). Saved views are listed under
the project's Views in the sidebar and in the command palette.

Boards, sessions, Code and the Inbox have no saved views; a `kind` column
can be added when one of them needs them.
