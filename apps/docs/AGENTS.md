# Documentation site (`docs.lictory.com`)

Static Fumadocs / Next.js export deployed to Cloudflare (`docs/operations/websites.md`).
Follow root `AGENTS.md` for product rules, glossary and writing style.

- **Generated reference pages:** `content/docs/reference/` is generated from the
  capability registry and agent event catalog. Never hand-edit generated files;
  run `bun run mcp:docs` after changing capabilities or events (`bun run check:rest`
  fails when stale).
- **Writing style:** Dry and direct; short sentences; canonical terms from root
  `AGENTS.md` (**project**, **Lictory Intelligence**, **Lictory Factory**,
  **Lictory Spaces**, **Lictory Channels**). No marketing filler (`simply`,
  `seamlessly`, `powerful`, `unlock`) or exclamation marks.
- **AI is always on:** Document connecting a model provider as part of initial
  instance setup. Do not document `"AI disabled"`, `"works without AI"`, or
  per-organization AI disable switches.
- **Build and indexing:** `bun run --cwd apps/docs build` runs
  `scripts/copy-shared-assets.mjs` and `scripts/check-site-indexing.ts out`.
  Run it after changing routes, metadata or `meta.json`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
