# The workspace shell

Lictory is one product. An organization uses one or both of its
[parts](parts.md), Work & Spaces and the Factory, and the shell makes them
read as one app: the same rail, sidebar, header, palette and empty states
around every page, and a single place where a module plugs in. It owns no
data; everything it shows comes from the modules' synchronized state.

## Information architecture

```text
┌──────┬──────────────────────┬──────────────────────────────┬────────┐
│ orgs │ New · Search         │ page (PageHeader + content)  │ Litto  │
│ rail │ Home                 │                              │ sheet  │
│      │ Inbox                │                              │ (work) │
│  +   │ Litto         (work) │                              │        │
│      │ Projects             │                              │        │
│      │ Agents     (factory) │                              │        │
│      │ Machines   (factory) │                              │        │
│      │ Spaces        (work) │                              │        │
│      │ Channels      (work) │                              │        │
│      │ Direct messages (w.) │                              │        │
│      │ Org settings         │                              │        │
│      │ account · sync       │                              │        │
└──────┴──────────────────────┴──────────────────────────────┴────────┘
```

A row marked with a part is there only when the organization uses it. The
Factory is not a destination: its work is on the project and the work item,
and only what belongs to the whole organization (Agents, Machines) has a
row.

- **The organization rail** lists every organization the person belongs to,
  with a dot when another organization has unread notifications, and a way to
  create one when the instance allows it. One organization is the common case
  and reads as the app's anchor. The rail appears on wide windows (96rem and
  up) beside the full sidebar and in the phone drawer. On laptops its 48px go
  to the work instead: at 1280 to 1440px they decide whether an item's review
  rail fits beside its discussions, and the organization menu at the top of
  the sidebar switches organizations there.
- **The sidebar** holds the registered sections in a fixed order. Groups fold
  under their caption (remembered per organization in this browser); a folded
  group still shows its count. The sidebar is resizable (its edge is a window
  splitter, by drag or keyboard; double-click resets) and dragging it past its
  narrowest folds it to the compact sidebar. Compact, every section becomes
  icons and the rail gives way to the organization menu.
- **Phones** get the rail and sidebar in a drawer, opened from the top bar,
  which also carries a dot when something addressed to the person waits.
- **New** starts what the organization makes: a task for an agent, a proposal
  (a backlog item for someone who may not propose), or both in a menu. With
  one thing to start, the button names it and starts it.
- **Projects** holds the project in context (named by the route, or the last
  one visited) with its queues, delivery surfaces, code changes, teams and
  saved views. With the Factory alone it is Tasks, Board and Code changes,
  never folded. Its spaces are listed once, first in the Spaces section.
  Organization-level pages keep the last project in context rather than
  dropping the person out of it.

## Home

Home is the organization's index (`/{org}`). It answers "what waits on me and
what is being worked on?" before any module. With the Factory alone it leads
with the task composer instead: "What should we build?".

- **Set up {organization}** is a checklist for administrators, derived from
  data: each step is done when its data exists, so it cannot lie, and the next
  step is the single primary action. The parts decide the steps. The last one
  is a first task, a reviewed proposal, or an agent that built an approved
  specification. Model connections are private, so Home asks for them when an
  administrator opens it with the Factory on. It leaves Home by itself, and sits below Waiting on you when
  something waits (`components/shell/home/setup.ts`).
- **Waiting on you** is the Inbox's queue (questions agents ask
  me, reviews requested, pull requests to approve, page changes to review or
  merge, changes requested, blocked items): the same entries, the first few,
  then one row naming the rest by kind ("2 blocked items · 1 failed agent
  session", `waitingKinds`) and linking to the Inbox, so the count and the
  card reconcile. The greeting, the card and the Inbox tab count the same
  list (`waitingOnYou` in `components/shell/home/derive.ts`). With nothing
  waiting the greeting says "Nothing waits on you", and unread updates are
  counted beside it, never "caught up" while the Inbox has news.
  An agent's question is a compact `ApprovalRequest`, reviewed in place
  before it can be approved; agents come first, because a waiting agent is
  stopped.
- **In progress** (**Running now** with the Factory alone) is one list of what
  people and agents work on. A session that already waits on me is not in it,
  so nothing is listed twice.
- **Ready to start** is work that is mine or unassigned and may start now: the
  claimability rule ([claims](claims.md#claimability)) the item page and the
  project's Agent queue show: agreed scope, readiness, no blocker, no live
  claim. A ready specification whose scope nobody accepted waits on a person
  under Waiting on you instead, never in both. Work assigned to someone else is
  theirs to start.
- **Recent outcomes** is what finished in the last seven days.
- **Recently edited pages** are pages whose published version changed last.
- **Needs an administrator** (organization administrators only, nothing while
  all is well): offline or never-started machines of the organization, queued
  sessions no machine can take, code host or Slack connections that stopped
  working (`components/shell/home/admin-health.tsx`), and the monitor's database
  checks narrowed to the organization (`domain/administrator-health.ts`):
  background work the worker has not reached, email and Lictory Intelligence
  runs that failed, and, for instance administrators, the replication slot. The
  instance's monitor alerts the operator about the same things; the organization
  administrator who can fix them, or tell the operator, is told where they look.
  Backups and disk are checked only by the monitor: they live on the server, not
  in the database.

Lists other than Waiting on you are hidden while empty; Waiting on you says
so in one line. Queues that need Work & Spaces are left out without it.

Every list is derived from synchronized state in the browser
(`components/shell/home/derive.ts`); nothing polls.

## How modules plug in

The registry (`apps/platform/src/components/shell/nav-registry.tsx`) is two
static lists. Static on purpose: their order is the order people see, and the
hooks the shell calls for each entry run in a stable order.

- **Sections** (`navSections`) name a module, its icon, its page and the part it
  belongs to, and render its rows with the shared sidebar parts, which draw both
  the full and the compact sidebar.
- **Badges** (`useBadge` on a section) are a count, what it counts, a tone
  and whether it counts toward the desktop dock. `strong` is addressed to the
  person (mentions, direct messages, requests); `quiet` is activity worth a
  glance. What waits on the person counts toward the dock or taskbar badge
  (the Inbox's Waiting on you, mentions, direct messages), so the dock shows the
  sidebar's numbers: the shell sums them into one source of the desktop
  bridge (see [Desktop app](#desktop-app)). A count another badge already
  holds never docks and is shown as a dot (the agents that wait on me, which
  are in Waiting on you).
- **Palette providers** (`paletteProviders`) return candidates for the typed
  query; the palette matches, ranks, caps and groups them, and every section
  automatically gets a "Go to" command.

Each module keeps its section and palette in its own folder
(`components/channels/nav.tsx`, `components/factory/nav.tsx`,
`components/code/code-nav.tsx`); the registry only lists them. Code has no
section: pull requests are found on their work item, in the project's Code
changes and in the palette.

A page says which part it belongs to with `staticData.part` on its route. An
old link to a part that is off opens a page that says so, and an
administrator can turn it on there (`components/workspace/part-gate.tsx`).

## Routes and reserved project keys

Module pages live at fixed organization-level segments (`/{org}/channels`,
`/{org}/factory`, `/{org}/code`, `/{org}/spaces`, `/{org}/inbox`,
`/{org}/search`). They rank above the project segment (`/{org}/{project}`),
so those words are reserved project keys: the server refuses a project whose
key would be shadowed by a module page. The addresses did not change when the
sidebar did: Agents is `/{org}/factory/agents`, Code changes is `/{org}/code`,
and `/{org}/factory` and `/{org}/factory/runners` forward to where their
content is now, so links in messages and scripts keep working.

## Desktop app

`desktop()` (`lib/desktop.ts`) returns the bridge the desktop app's preload
exposes, or null in a browser, where nothing changes. The web side has one
owner, `lib/desktop-bridge.ts` (mounted once in the signed-in layout; see
[the desktop app](./desktop.md#the-bridge)):

- **The badge is a sum of sources**, and the bridge alone calls
  `setBadge`. The shell's `dock` badges of the open organization (the
  Inbox's Waiting on you, channel mentions and direct messages, from live state) are
  one source (`useDesktopBadgeSource("sidebar", …)`), and the shell names
  that organization (`useDesktopOpenOrganization`). Unread notifications
  that ask something of the person are the other source, for the person's
  other organizations only: the open one's would count twice, and a
  notification outlives the state it announced (a review answered, a
  conversation read). They all still arrive as native notifications.
- **`onNavigate`** requests (deep links, notification clicks, the tray) go
  through the router, only to paths inside the app: other origins and the
  account flows are refused.
- **The title bar is the desktop app's.** Its window draws a 40px top bar
  (with the macOS window buttons, or the Windows controls it overlays) and
  the server switcher, and shows the page in a view below and beside them.
  The page therefore leaves no room for window buttons and declares no drag
  regions; `PageHeader` is an ordinary header.
- ⌘1 to ⌘9 belong to the desktop app, which switches servers with them;
  organizations switch from the rail, the organization menu or the palette.

## Visual language

One `PageHeader` (back, breadcrumbs, title, meta, tabs, actions; 44px, on
the page's surface) starts every module page. On phones the header and the
shell's top bar are one 48px bar: a mounted `PageHeader` claims the bar
(`PhoneChromeContext`) and draws the navigation button before its title and
search after its actions, and pages without one keep the shell's own bar.
A page that searches its own content (a channel) says so (`ownSearch`) and
the global search gives way on phones, so the bar has one search icon; a
page with its own create (`ownCreate`) likewise has one "+".
People, agents and policies are drawn by the identity components, states by
`StatusChip` and `sessionState`, lists by `Panel` and `ListRow` (see
`apps/platform/AGENTS.md` and the gallery at `/{org}/design-system`). The work sits in one framed surface on
the sidebar's tone; the current sidebar row is a raised card. Empty states
say what will appear and what to do first (`EmptyState`, `MissingState` from
`@lictory/ui`), never only "nothing here". Light and dark come from the same
tokens (`packages/ui/src/styles.css`); see [accessibility](./accessibility.md)
for the contrast and keyboard requirements every part meets.
