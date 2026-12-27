# Marketing website (`lictory.com`)

Follow root `AGENTS.md`. Positioning strings live in `src/lib/site.ts`; say
"agent", never "AI employee". Brand assets come from `packages/ui`
(`bun run --cwd apps/marketing assets`). `public/pictures` shows the real product:
fictional people, no real model name beside scripted output. After changing routes or
metadata, run `bun run --cwd apps/marketing build:cloudflare`: it checks the
static export's canonicals, and only the deploy workflow runs it otherwise.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
