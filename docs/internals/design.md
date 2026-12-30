# Identity and illustrations

The definitive artwork is the standalone logomark in
`packages/ui/public/brand/lictory-logomark.svg` and the combined mark and wordmark in
`packages/ui/public/brand/lictory-logo.svg`. Use the supplied wordmark rather than recreating
it with application text. Preserve the artwork's proportions and leave clear
space around it.

Use the identity in one color with strong contrast. UI components render the
SVGs as masks so they inherit the foreground color in light and dark themes.
Social previews render the combined SVG in white on a dark background.

The browser icon places the logomark on an ink (`#171C19`) tile. The Apple touch
icon is a 180px raster export of that icon. Email headers use a dark (`#18181B`)
PNG export of the combined logo because email clients do not consistently support
SVGs or CSS masks. Regenerate these derived assets when replacing the definitive
artwork.

## One visual language

The application, the website and the documentation share one token set
(`packages/ui/src/styles.css`) and read as one product: a calm instrument
panel for agreeing on what to build.

- **Color.** Cool, nearly neutral grays. White surfaces on a gray shell
  (`--shell`, also the sidebar); recessed trays (`--tray`) hold raised white
  cards. Ink text, black primary actions, blue only for focus, and one orange
  accent (`--brand`) for marks and live highlights, never for body text. Dark
  mode is neutral charcoal with the same structure: trays darker than cards.
  Success, warning and destructive keep at least 4.5:1 on every surface; use
  the tokens (`text-warning`, `bg-success/8`), not palette colors.
- **Type.** Geist for the interface and reading text. Section captions are
  sans 12px semibold in the muted color. Geist Mono is only for
  identifiers (keys, revisions, SHAs, branches, handles) and code, so an
  identifier always looks like one.
- **Shape.** Pills for every action and status; concentric radii everywhere a
  card sits in a tray (outer radius = inner radius + padding). Surfaces
  separate with hairline rings; real shadows are for what floats.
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
  one statement, its evidence as pills, and one next action. Lists name
  their columns and keep them aligned. Every row of a list has one 20px
  leading slot (a 16px icon or a 20px avatar), so titles share one edge; on
  phones a row's key and title read as one wrapped line rather than a key
  beside a hanging column. Placeholders keep 4.5:1 like any text
  (`text-placeholder`) and read as examples ("e.g. …"), never as a value
  that looks filled in. A faint diagonal hatch (`--hatch`) only
  fills the trays that frame website illustrations and the sign-in backdrop.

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

Personal colour themes override colours only, so structure, type and radius
stay Lictory's. An organization's brand color tints the default theme's
primary actions and accents; see [organization branding](./branding.md).

## The public website

lictory.com and docs.lictory.com have their own look: large type, one cobalt and
pictures made of dots. Colors, the heading style and the fonts are in
`packages/ui/src/sites.css`; the marketing site's buttons and footer are in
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

## Application illustrations

Lictory is a calm, document-first workspace for collaborative requirements review.
Its visual language is the shared one above: cool neutral surfaces, ink text,
black pill controls, Geist typography and hairline rings. Dark mode uses
neutral charcoal with the same structure. Compact controls and readable
specification content take priority over decoration. Buttons and filter
triggers are pills; text fields and the selects of a form are rounded
rectangles with one radius at every height, so a short settings field and a
tall sign-in field read as the same control.

Illustrations extend that language as isometric line drawings: hairline
outlines, light faces and quiet dashed guides on a rounded plate, drawn in the
same 2:1 projection. Each scene has one accent object, the thing the state is
about (the retry key, the lens, the next tile), in the theme's interactive
color (`--ring`); everything else stays neutral. Avoid characters, logos,
lettering, scenery and decorative color. Keep silhouettes legible at 112px.

The artwork is Lottie, drawn as SVG, so it stays sharp at any density and takes
the theme without reloading: every fill and stroke carries a paint role as its
class (face, side, line, faint, ghost, accent and a few more), and
`styles.css` colors the roles from the current tokens. Light, dark and every
personal palette therefore recolor the same animation, and an accent always
matches the theme's own interactive color.

Motion follows one rule set. A scene assembles once when it appears and comes
to rest on a still frame, so an idle state costs nothing. Hovering it, or
tapping it on a touch screen, plays a short reaction (the key is pressed, the
lens sweeps, the barrier drops and lifts) that returns to exactly the resting
frame; the scene tests check that every animated property agrees at those
frames. With reduced motion the scene shows the resting frame and never
moves. Nothing loops.

Use illustrations on spacious empty states, missing resources and recoverable
page errors. Preserve the adjacent explanation, state icon where applicable,
and useful next action. Keep compact lists, validation, loading, discussion
prompts and populated documents visually quiet. Artwork is decorative, has an
empty alternative, and never communicates readiness or approval by itself.

The shared set covers proposals, inbox, planning, search, recovery and knowledge.
Project views have dedicated artwork for personal review, team review, blockers,
ready work, drafts and recently updated items. Extra search filters use the
shared search illustration; clearing them restores the view's own artwork.

## Building and delivering the artwork

The scenes are TypeScript in `packages/ui/src/illustrations/`: a small Lottie
writer, isometric primitives (plates, cards, keys, guides) and one module per
scene that composes them and declares two segments, `intro` and `react`, as
Lottie markers. Writing the animations as code keeps them reviewable in a pull
request, lets every scene share one projection and stroke weight, and keeps
the resting-frame rule testable. The output is ordinary Lottie JSON, which any
Lottie player or editor opens; its built-in colors are the light palette, used
wherever the stylesheet is missing (the last-resort error pages).

The SVG player (`lottie-web`'s light build, under 50 kB compressed) and each
scene load on demand, the first time a page shows an illustration, then come
from the browser cache with the rest of the application's hashed chunks. If
they cannot load (offline, a newer release replaced them), the artwork's space
closes and the state keeps its explanation and actions.
