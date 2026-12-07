# Marketing website (`lictory.com`)

Static Next.js export deployed to Cloudflare (`MARKETING_STATIC_EXPORT=true`,
see `docs/operations/websites.md`). Follow root `AGENTS.md` for product rules,
glossary and writing style.

- **Positioning and AI:** Hero "Agents do the work. People decide."
  (`heroTitle`; `siteTitle` and `siteCardTagline` in `src/lib/site.ts`; the
  README heading and the social card reuse it). The one-liner `siteTagline`
  (README, docs home, llms.txt) is the only place that says "AI employees";
  everywhere else say "agent". AI is always on: never claim Lictory `"works without AI"`
  or describe AI as an optional add-on.
- **Writing style:** Dry and direct; short sentences; concrete examples and
  illustrations over abstract paragraphs; canonical domain terms from root
  `AGENTS.md`. No marketing filler (`simply`, `seamlessly`, `powerful`,
  `unlock`) or exclamation marks.
- **Shared assets and build:** Brand assets come from `packages/ui` via
  `scripts/copy-shared-assets.mjs` (`bun run --cwd apps/marketing assets`).
  Verify static export and canonicals with
  `bun run --cwd apps/marketing build:cloudflare`
  (`scripts/check-site-indexing.ts --exact-canonicals out`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
