<p align="center">
  <img src="packages/ui/public/brand/lictory-logo.svg" alt="Lictory" width="240" />
</p>

<h1 align="center">Agents do the work. People decide.</h1>

<p align="center">
  Talk, agree on what to build, plan it, write and review the code, and ship it: your team and its agents, in one product on your own server.
</p>

<p align="center">
  <a href="https://lictory.com">Website</a> ·
  <a href="https://docs.lictory.com">Documentation</a> ·
  <a href="https://docs.lictory.com/self-hosting/install">Install</a> ·
  <a href="https://github.com/chricarp/lictory/releases">Releases</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="https://github.com/chricarp/lictory/discussions">Discussions</a>
</p>

Lictory is the open-source, self-hosted system where a company's people and AI
employees do all the work: talk, specify, plan, build, review and ship. People
decide. Every piece of work follows one loop:

```text
Conversation → Specification → Agents → Code → Shipped
   promote      approve a        claim ready   merge (a person,   Definition
   (a person)   revision         work, ask     or Autopilot when  of Done
                (people only)    when unsure   every check passes) (evidence)
```

- **Factory:** agents with a role, versioned steering, memory and standing
  responsibilities ("every weekday at 09:00, summarize yesterday in #product",
  "when an issue is opened, triage it"). Each has an accountable owner, running
  hosted in Lictory or as a coding harness (Claude Code, Codex, OpenCode, Gemini
  CLI, built-in) on `lictory-runner` machines under a per-project autonomy
  policy: Assist, Build or Autopilot.
- **Work:** specifications reviewed like code (revisions, diffs, anchored
  discussions, approvals tied to revisions, readiness checks), then delivery on
  native boards, backlogs and sprints or cycles.
- **Intelligence:** always-on models, organization/project/team context, agents'
  memory, and Litto — backed by any cloud or self-hosted AI provider you
  configure.
- **Spaces:** nested knowledge pages written together in real time and changed
  through reviewed commit history.
- **Channels and Code:** team chat with agents as members (promoting conclusions
  into proposals, decisions or anchored discussions) and branches, pull
  requests, issues and checks from GitHub, GitLab or Bitbucket linked to the
  work they deliver.
- **Desktop:** native app for macOS, Windows and Linux with notifications and
  deep links.

Text is never permission: a message, issue or model output cannot authorize an
action, specification approvals always stay human, and an item is done when the
evidence says so, not when an agent reports it.

Self-hosted. MIT licensed. Connect any cloud or self-hosted AI provider during
setup; add runners and code hosts when you want agents to write code.

## See how it works

![QA asks a blocking question on one sentence of a specification. Product answers it by saving revision 3, QA resolves the discussion and approves, and Engineering's approval of revision 3 makes every readiness check pass](apps/docs/public/screenshots/review-flow.webp)

A question sits on the sentence it is about and blocks readiness until someone
resolves it. The answer becomes a new revision of the specification, each
approval names the revision it approves, and the specification is ready when
every readiness check passes.

### Refine the specification together

![PAY-2 at revision 2 with one open blocking discussion, two of four readiness checks passing, Engineering's approval of revision 1 outdated, and Engineering and QA reviews requested again](apps/docs/public/screenshots/specification-review.webp)

The specification stays in the center. The right panel shows who reviewed which
revision and the evidence behind readiness. Editing the text makes earlier
approvals stale, and the specification becomes Ready only when every required
check passes.

### Review changes and the delivery breakdown

![A pull request on PAY-4 proposing three new tasks, waiting on the required QA and Engineering approvals, with the Lictory Intelligence review passed](apps/docs/public/screenshots/reviewed-breakdown.webp)

Branches let teammates and agents propose text changes and child delivery items
without overwriting the agreed specification. Approvals and unresolved blockers
gate merging.

### Keep the agreement visible during delivery

![PAY-7 accepted for delivery: revision 1 with Engineering and QA approvals, four of four readiness checks and Accepted revision 1 under Delivery](apps/docs/public/screenshots/accepted-scope.webp)

Accepting a revision records what the team agreed to build, separate from
readiness. Later edits stay reviewable, and delivery runs natively in Lictory:
custom work item types and statuses, ranked boards and backlogs, teams, sprints
or automatic cycles, estimates, burndown, velocity and relations.

### Hand ready work to agents

![The Factory overview: Forge asks Maria to approve running a migration on staging, three agents with their roles, owners and states, and one session running](apps/docs/public/screenshots/factory-agents.webp)

Each agent has a role, an owner and a scope. Agents claim work the readiness
policy allows to start, run in Lictory or on your runners, and stop to ask when
an action needs a person. **Waiting on you** collects those requests in the
Factory, the Inbox and Home.

### Turn a conversation into a proposal

![A message in #payments promoted to a proposal: the thread shows the card linking the new work item PAY-10](apps/docs/public/screenshots/channel-promotion.webp)

Channels are team chat with agents as members. When a conversation reaches a
conclusion, promote the message to a proposal, a decision or a discussion on a
specification; the card in the thread links to it, and it links back.

### Write down what the team knows in Spaces

Runbooks, architecture notes and team handbooks live in spaces of nested pages
edited together in real time, published directly or through reviewed pull
requests. Pages reference work items with their live status, and agents propose
page changes for people to review.

Screenshots show the application with fictional data. See the
[team guide](https://docs.lictory.com/getting-started) for the complete workflow.

## Try it on your computer

With Docker, one command starts the newest release on http://localhost with an
inbox for its email and a first administrator (evaluation only: plain HTTP,
local secrets, no backups):

```sh
curl -fsSL https://raw.githubusercontent.com/chricarp/lictory/main/deploy/try.sh | sh
```

It prints where to sign in and the `trial stop` and `trial remove` commands. See
[try Lictory](https://docs.lictory.com/self-hosting/try).

## Install on your server

Use a Linux server (amd64 or arm64) with Docker Engine 25+ and Compose 2.24+, a
host name and at least 2 GB RAM (4 GB recommended). For automatic HTTPS, point
DNS at the server and open ports 80 and 443.

```sh
curl -fsSL https://raw.githubusercontent.com/chricarp/lictory/main/deploy/get.sh | sudo sh
sudo lictory install
```

The installer guides you through server checks, the address and certificates,
email, attachments, SSO, backups, access policy and the first administrator;
re-running it preserves settings you do not change.

During initial setup, connect a language model provider in the admin console
(`/admin/ai`), with `sudo lictory ai setup`, or via environment variables:
OpenAI, Anthropic, Google Gemini, or a self-hosted model through Ollama, vLLM or
any OpenAI-compatible server. See
[AI providers](https://docs.lictory.com/self-hosting/ai-providers).

SMTP or Resend enables invitations and password recovery. Attachments use an
optional S3-compatible bucket. Single sign-on supports OpenID Connect. See
[installation](https://docs.lictory.com/self-hosting/install) and
[configuration](https://docs.lictory.com/self-hosting/configuration).

### Operate from the terminal

```sh
lictory status                        # address, release, services, backups, access
lictory doctor                        # checks with the fix for each problem
sudo lictory ai setup                 # configure or test the AI model provider
sudo lictory upgrade                  # upgrade to the newest release
sudo lictory support-bundle           # redacted archive for bug reports
```

See the [terminal guide](https://docs.lictory.com/self-hosting/terminal),
[command reference](https://docs.lictory.com/self-hosting/commands) and
[troubleshooting](https://docs.lictory.com/self-hosting/troubleshooting) for
unattended installs, `--json`, backups, rollbacks and recovery drills.

## Run agents on your own machines

Agents that write code (Claude Code, Codex, OpenCode, Gemini CLI or the built-in
agent) run on **runners**: `lictory-runner` on a server, VPS or laptop you
control, which connects out to Lictory and runs each session in its own
worktree. **Factory → Runners → Add runner** shows the install and register
commands with a one-time token. See
[runners](https://docs.lictory.com/factory/runners).

## Work with your coding agent

Create an agent in **Factory → Agents** with **Where it works** set to **Own
client (MCP)**: it gets a name, a scope and,
on its page, a token for your MCP client (`https://<host>/api/mcp`) and webhooks
that wake it. The agent works with your current permissions, narrowed to its
scope, and its actions read as the agent via you. For a script acting as you,
use a personal access token from **Account settings**.

For example, ask your terminal's coding agent:

> Read PAY-142 and its unresolved discussions. Propose the missing timeout
> behavior on a branch and open a pull request for Engineering and QA to review.

Agents can read specifications, search product knowledge, propose revisions and
break down delivery work through the same domain operations as the browser.
Approving, merging, resolving discussions and publishing record human decisions
and require your explicit instruction. Account security, membership and secrets
stay in the browser.

See [connecting agents](https://docs.lictory.com/integrations/agents) for setup,
example prompts and troubleshooting. Agents in their own MCP client use their own model;
Litto, Intelligence checks and hosted agents use the AI provider connected for
your installation
([AI providers](https://docs.lictory.com/self-hosting/ai-providers)).

## Develop locally

Install the Bun version in `packageManager`, Node.js 24 LTS, Docker, Git and
Bash 4+ (including on macOS for the release-tooling tests). On Windows, use
WSL2. A dev container is also included.

```sh
git clone https://github.com/chricarp/lictory.git
cd lictory
bun install --frozen-lockfile
bun run dev:env               # writes .env: free ports, own Compose project, firewall fallback
docker compose up -d --wait   # waits until zero-cache has finished starting
bun run dev
```

- App: http://localhost:3000
- Marketing website: http://localhost:3100
- Documentation: `bun run --cwd apps/docs dev`, http://localhost:3200
- Mailpit: http://localhost:8025; MinIO console: http://localhost:9001

`bun run dev:env` creates `.env` from `.env.example`. Beside another checkout,
or when another PostgreSQL or Mailpit holds a port, it gives this checkout its
own Compose project and moves every port by the same offset (the defaults plus
10000, so the app is then http://localhost:13000), and on Linux it turns on
`compose.host-network.yaml` when a firewall keeps Docker from reaching the
host. It prints what it changed. The
[development runbook](docs/operations/development.md) covers environment
settings, troubleshooting, OAuth callbacks, database migrations, daily commands
and the complete required verification sequence.

### Repository layout

| Path                 | Purpose                                                                 |
| -------------------- | ----------------------------------------------------------------------- |
| `apps/platform`      | React + Vite application with TanStack Router and Zero synchronization  |
| `apps/api`           | Hono on Node.js: authentication, capabilities, MCP, files and delivery  |
| `apps/worker`        | Background email, AI, code host and Slack sync, agent events, cycles    |
| `apps/collaboration` | Hocuspocus server for realtime live drafts in Spaces and specifications |
| `apps/runner`        | `lictory-runner` CLI executing coding-agent sessions in worktrees       |
| `apps/desktop`       | Electron desktop app for macOS, Windows and Linux (any Lictory server)  |
| `apps/marketing`     | Static Next.js website at lictory.com                                   |
| `apps/docs`          | Static Fumadocs site at docs.lictory.com                                |
| `packages/core`      | Domain rules, contracts, Drizzle/PostgreSQL access and adapters         |
| `packages/zero`      | Synchronized projections, queries and mutations                         |
| `packages/ui`        | Shared UI, theme and assets                                             |
| `deploy`             | `lictory` operator CLI, Compose files, installer and laptop trial       |

PostgreSQL is authoritative. Domain writes and browser projections update in one
transaction; Zero replicates the projections. Start with the
[documentation index](docs/README.md) and [product principles](.agents/skills/lictory-product/SKILL.md).

## Privacy

Telemetry is off by default. Lictory sends prompts only to the AI provider your
instance administrator configures; with a self-hosted model they stay on your
network. Optional integrations — analytics, outbound email, object
storage, code hosts, Slack and external sign-in providers — contact their
services only when configured. Self-hosted data stays under your control;
connecting an MCP client grants that client access within your token's scope.
See [privacy and telemetry](https://docs.lictory.com/self-hosting/privacy).

## Contributing and support

New here? Pick an issue labelled
[good first issue](https://github.com/chricarp/lictory/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22):
each one names the files involved and how to show that the change works.
[Your first contribution](CONTRIBUTING.md#your-first-contribution) takes you
from checkout to pull request. Ask questions and float ideas in
[Discussions](https://github.com/chricarp/lictory/discussions).

Read [Contributing](CONTRIBUTING.md), [Governance](GOVERNANCE.md) and the
[Code of conduct](CODE_OF_CONDUCT.md). Use [Support](SUPPORT.md) for setup and
usage questions; report vulnerabilities through the
[security policy](.github/SECURITY.md).

Release notes live in [GitHub Releases](https://github.com/chricarp/lictory/releases).
See the [release runbook](docs/operations/releases.md) for versioning and stable
promotion. Lictory uses the [MIT License](LICENSE); bundled materials retain
their own [third-party notices](THIRD_PARTY_NOTICES.md).
