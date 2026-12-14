# Platform app

`src/router.test.ts` keeps module routes out of the project key space; its
failure names the fix.

## ui-sdk

Before using ui-sdk, follow the `ui-sdk` skill if it is installed and read
`node_modules/@ui-sdk/react/docs/llms.txt` (from the repository root). To build
a component, search `docs/core.md` there by heading and read `rendering.md`.

- Reach for `@lictory/ui/*` first; otherwise compose `@ui-sdk/react/<component>`
  parts and style them with state attributes (`data-checked:`, `data-open:`).
- Never write `role`, `aria-checked` or `aria-selected` for a widget by hand;
  use the ui-sdk component.
- A popup root you compose yourself takes `container={popupContainer()}` from
  `@lictory/ui/popup`.
- Focus is `focus-ring` (`focus-ring-inset` for full-bleed rows in a clipping
  container) with `outline-none`. Theme ui-sdk through its `--ui-*` tokens,
  never `!important`.
- Parts that render `div`, `span` or `li` inherit the themed default
  (`packages/ui/src/ui-sdk.css`) for anything their classes leave out: set
  background, border, radius and shadow explicitly when the design differs.
- A link that looks like a button is `<Button render={<Link href="…" />}>`,
  never a button inside a link. A native `<button>` with a click handler stays
  native.
- Hand-rolled on purpose: the Tiptap suggestion list, the pane resizer, the
  Litto dock's phone sheet, the row preview card.

## Shell

Modules plug into `src/components/shell/nav-registry.tsx` (`navSections`,
`paletteProviders`, `homeCards`); concepts in
[the workspace shell](../../docs/internals/shell.md).

- Build a sidebar `Section` from `components/shell/sidebar-parts`: they draw
  the full, compact and phone sidebars, so never branch on width.
- Badges: `strong` is addressed to the person (mentions, direct messages,
  requests), `quiet` is activity; set `dock` only for mentions and direct
  messages. The shell sums them; only `lib/desktop-bridge.ts` calls
  `setBadge`.
- Every module page starts with `PageHeader`. `description` is an info button,
  never a paragraph under the title. Pass `ownSearch`/`ownCreate` when the
  page has its own.
- Empty states say what will appear and what to do first (`EmptyState` for
  lists, `MissingState` for pages, `headingLevel={2}` under a `PageHeader`). A
  page with no data is one `MissingState` with one primary action: no zero
  stat cards beside it. One piece of art per state.

## Shared building blocks

Use the components in the gallery at `/{org}/design-system`
(`components/shell/gallery.tsx`) instead of drawing your own, and extend them
when a module needs more: `Actor`/`AgentActor`/`PolicyActor`/`Facepile` for
people and agents (never hand-drawn initials or robot glyphs),
`sessionState` + `SessionStateChip` for sessions and claims, `StatusChip` for
any other state (no new pill styles), `ListRow`/`Panel` for rows,
`ApprovalRequest` for agent approvals, `PullRequestHeader`/`MergeBox` for pull
requests. Captions are sans; mono is only for identifiers and code.
