# Identity and illustrations

The definitive artwork is the standalone logomark in
`packages/ui/public/brand/lictory-logomark.svg` and the combined mark and wordmark in
`packages/ui/public/brand/lictory-logo.svg`. Use the supplied wordmark rather than recreating
it with application text. Preserve the artwork's proportions and leave clear
space around it.

Use the identity in one color with strong contrast. UI components render the
SVGs as masks so they inherit the foreground color in light and dark themes.
Social previews render the combined SVG in white on a dark background.

The browser icon, the Apple touch icon (a 180px raster export of it) and the
desktop app's icon place the logomark in white on a cobalt tile, on the website
and in the application alike. Email headers use a dark PNG export of the
combined logo because email clients do not consistently support SVGs or CSS
masks. Regenerate these derived assets when replacing the definitive artwork.

## One design language

lictory.com, docs.lictory.com, the application, its emails and the desktop app
are one brand. They share:

- **Color**: near-black ink on a pale cool ground, and one cobalt. The values
  are in `packages/ui/src/brand.css` and nowhere else. `sites.css` maps them for
  the websites, `styles.css` for the application, and
  `@lictory/core/branding/palette` repeats them for what cannot read a
  stylesheet (email); a test keeps the copy equal.
- **Type**: Hanken Grotesk, tight and medium in weight, for titles and headings.
- **Dot pictures**: real things redrawn in dots (`packages/ui/src/dots`).
- **Rules and space instead of boxes** to hold a page together, and 8px corners
  on what can be pressed.

A public page and a work screen then differ, on purpose:

|              | Public page                            | Work screen                                                              |
| ------------ | -------------------------------------- | ------------------------------------------------------------------------ |
| Read         | once, from top to bottom               | all day, by scanning                                                     |
| Text         | Hanken Grotesk, large                  | Geist, 13px, which stays legible small and in columns                    |
| Headings     | 40px and up                            | 34px at most (Home, sign-in), 27px for an item, 17px for a section       |
| Cobalt       | whole fields, links, buttons, pictures | the main action, links, the current place. A whole field only at sign-in |
| Other colors | green for a passed check               | five status tones, people and agents, statuses and labels a team chose   |
| Dots         | on most pages                          | only where there is no work yet, or a page is missing                    |
| Motion       | the dots part under a pointer          | none that delays work                                                    |
| Theme        | the site's own, light                  | six themes, light and dark, and the organization's color                 |

## The application

`/{org}/design-system` shows all of this in every theme; look there before
drawing something new.

- **Color by job.** A component names the job, never a color:

  | Token                                             | Job                                                                                          |
  | ------------------------------------------------- | -------------------------------------------------------------------------------------------- |
  | `primary`                                         | the main action: one per place. Also the count of what waits on you, in the sidebar          |
  | `link`                                            | words that lead somewhere or can be pressed                                                  |
  | `brand`                                           | marks: the current place, a section's icon, unread, a drop line. Not text                    |
  | `accent`                                          | the tint under what is selected, with `accent-foreground` on it                              |
  | `info` `success` `warning` `destructive` `merged` | the status tones. On their own tint, their `-ink`: `bg-success/8 text-success-ink`           |
  | `hue-*`                                           | colors a team picked for its statuses, labels and types; words on the tint take their `-ink` |
  | `series-*`                                        | the lines and marks of a chart. A color stays with what it stands for                        |
  | `input`                                           | the edge of a control, at full strength                                                      |
  | `ring`                                            | focus, never a state                                                                         |
  | `field`                                           | the plane behind sign-in, with white on it                                                   |
  | `art`                                             | dot pictures                                                                                 |

  Never Tailwind's palette (`text-amber-600`) or a hex value: it would be right
  in one theme and wrong in the others.

- **Themes.** A person picks one of six themes, each with a light and a dark
  side. A theme sets the colors under "What a theme sets" in `styles.css`, all
  of them, and nothing else; the rest is derived, and type, corners and shadows
  stay Lictory's. `theme.test.ts` checks every theme, light and dark: text,
  links and status words keep 4.5:1 on every surface, marks, control edges and
  focus 3:1. To add a theme, add its block and its name in
  `@lictory/core/lib/appearance`; the tests say what is missing. An
  organization's color takes cobalt's place on the main action and on marks, in
  the default theme only; see [organization branding](./branding.md).
- **Type.** Titles and headings use one of the `type-*` utilities, which carry
  family, size, weight and spacing together: `type-hero` (one greeting per
  screen), `type-title` (the item, page or pull request a screen is about),
  `type-empty`, `type-figure` (the number a report is about), `type-page` (the bar above a module's page, a dialog),
  `type-section`, `type-column` (board columns) and `type-doc-1` to `-3`
  (headings inside a document). Everything else is Geist, 13px for rows and
  controls, 12px for facts beside them. Geist Mono is only for identifiers (keys,
  revisions, SHAs, branches, handles) and code. No uppercase captions.
- **Shape.** Four corners: 6px for what sits inside a control and for chips
  (`rounded-sm`), 8px for every button, field and menu trigger (`rounded-md`),
  10px for a card in a tray (`rounded-lg`), 14px for a panel, a dialog and the
  work's frame (`rounded-xl`). Round is for people, counts, dots, switches and
  progress. Surfaces separate with hairlines; shadows are for what floats.
- **Sections.** A `Panel` is a rule, a heading with its icon and count, and rows
  on the section's own edge. It has no box, and its rows no side padding: their
  highlight reaches 8px past the text. What keeps a box is one object, not a
  section: a form saved or changed as a unit (settings), a sprint in the backlog
  that work is dropped into, a card, a table with its own columns, a short list
  inside the item page's text column (knowledge, relations).
- **Current and selected.** The current place in the sidebar is a raised row with
  a `brand` icon. The open row of a list has a `brand` edge, a checked one the
  `accent` tint, a chosen option card a 2px `brand` outline. Never color alone.
- **Status grammar.** A status is one `StatusChip`: 20px tall, 6px corners,
  sans 12px medium, an icon and a label, a soft tint with a hairline ring of
  the same hue. Five tones, and color only when it means something:
  attention (amber) for what waits on a person, info for what is in motion,
  success for done or passing, danger for what failed or blocks; everything
  else is neutral. An agent session and the claim it works for share one
  vocabulary (`sessionState`), so no two panels name the same state
  differently.
- **Identity.** A person is a circle in a color derived from their id (the
  same on every page and device, whichever component draws it: settings,
  pickers and discussions included, never a grey disc), with their photo
  when they have one; at 16px one initial, with the name on hover. An agent
  is a rounded square tinted with its own color (never the neutral slate a
  policy's tile uses) with its emoji (and a small robot badge from 24px), and always reads
  "Forge via Ada": an agent acts for its owner. What a policy did by itself
  reads "Build policy (set by Ada)". People seen through Slack carry the
  Slack mark.
- **Structure.** The specification is the primary surface. Workflow state is
  one statement, its evidence as chips, and one next action. Lists name
  their columns and keep them aligned. Every row of a list has one 20px
  leading slot (a 16px icon or a 20px avatar), so titles share one edge; on
  phones a row's key and title read as one wrapped line rather than a key
  beside a hanging column. Placeholders keep 4.5:1 like any text
  (`text-placeholder`) and read as examples ("e.g. …"), never as a value
  that looks filled in.
- **Dates.** One system, from `@lictory/core/lib/work-items`: a moment
  reads relative (`relativeTime`, "9m ago") with the exact time on hover
  (`absoluteTime`, "Nov 27, 2026, 4:50 AM"); a day reads `formatDate`
  ("Nov 27, 2026"). Never the runtime's numeric default.

- **Layout.** On desktop the navigation sits on the gray shell and the work
  sits in one rounded white frame beside it, so pane dividers end at the
  frame instead of the window edge. Litto's side sheet is a second frame
  beside the first. Panes inside the frame size to the frame (a named
  container, `@container/frame`), not the window: the item list shows from
  1040px of frame, the review rail from 848px (a "Review & details" drawer
  otherwise). A specification's discussions take a column beside the rail
  while the text keeps about 420px, the rail's place when only one fits, and
  a sheet on phones. Opening Litto therefore folds only what no longer fits; a large
  display keeps everything open.
- **Resizable panes.** The item list, the review rail and Litto's sheet can be
  resized from their edge: drag it, or focus it and use the arrow keys
  (Shift for larger steps, Home and End for the limits). A drag that ends
  near the default width settles on it, double-click returns to the default,
  Esc cancels a drag, and dragging the list well past its minimum folds it
  away. A pane never grows past what keeps the document readable, and a wider
  pane gives its extra room back when the window narrows. Widths describe the
  screen, so they are kept per browser, not per organization or account.

On a phone the same rules hold with less around them: the bar has no border,
titles are 25px, targets are at least 44px tall where a finger decides, and an
empty state's picture keeps its size.

## The public website

lictory.com and docs.lictory.com have the language at its loudest: large type, whole
fields of cobalt and pictures made of dots. The colors come from `brand.css`
through `packages/ui/src/sites.css`, which also has the heading style; the
marketing site's buttons and footer are in
`apps/marketing/src/app/styles.css`, its header in `header.css` beside it.

- **One color.** Cobalt is links, the main button and whole fields with white on
  them. The rest is ink on a pale ground.
- **Type** is Hanken Grotesk, headings large and tight. Views of the product
  keep Geist, as in the app.
- **Pictures** (`packages/ui/src/dots`, `<Dots art phone />`) are real things
  redrawn in dots: a hand, a scale, a server. A phone has its own drawing, with
  dots the right size. A picture says something about the page. Sources are in
  `THIRD_PARTY_NOTICES.md`.
- **Product scenes** follow one item from a message to a merge. Draw them with
  the shared parts in `apps/marketing/src/components/scenes`. Match the app’s
  screens and compose the phone view separately. Keep the app colors together
  in `scenes.css`. The words “three times” stay green after the review so the
  edit is clear even in a still. People, agents and work are made up. Never
  name a model beside scripted output.
- **Two scenes play** once as they come into view. A person reviews a
  specification and answers an agent’s question. Both can pause and replay.
  The server renders the last frame, which stays put without script or with
  reduced motion.
- **The header** stays at the top and takes the color of what is under it. A
  cobalt field directly in `main` and a cobalt footer each end with
  `<CobaltHeader />`, a white copy clipped to the field's edges. The one real
  header lies above these copies, transparent, and receives every click,
  focus and screen reader.
- **Motion** stands still under reduced motion, and a page is complete without it.
  The website's dots part under a pointer and settle back
  (`apps/marketing/src/behaviors/dots.ts`). Until then a picture is an image and
  nothing runs; a device that cannot keep up keeps the image.
- **One look in both themes.** The website is light whatever the system says;
  the documentation follows the reader's theme.

The website's pages ship without the React runtime: what moves or answers a
click is a small behavior on server-rendered markup (`apps/marketing/src/behaviors`).

## Dot pictures in the application

`<DotArt kind />` (`packages/ui/src/dot-art.tsx`) draws the picture of an empty
state, a missing page or a recoverable error. The files are the documentation's.
In the application each is a mask filled with the theme's `--art`, so one file
serves every theme and an organization's color. It is decoration with an empty
alternative: the heading, the explanation and the next action beside it carry the
meaning, and it never communicates readiness or approval.

One picture per screen, and only where there is room and no work: never in a
list with rows, beside validation, or while something loads. They stand still.
A new kind needs a thing that says what the place is for, drawn as in
`packages/ui/src/dots`, with its source in `THIRD_PARTY_NOTICES.md`.
