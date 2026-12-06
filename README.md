<p align="center">
  <img src="packages/ui/public/brand/lictory-logo.svg" alt="Lictory" width="240" />
</p>

<h1 align="center">From conversation to shipped code. People decide.</h1>

<p align="center">
  The open-source control plane of a software factory: your team and its agents in one self-hosted product.
</p>

<p align="center">
  <a href="https://lictory.com">Website</a> ·
  <a href="https://docs.lictory.com">Documentation</a> ·
  <a href="https://docs.lictory.com/self-hosting/install">Install</a> ·
  <a href="https://github.com/chricarp/lictory/releases">Releases</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="https://github.com/chricarp/lictory/discussions">Discussions</a>
</p>

Lictory is where a software team and its agents talk, agree on what to build,
plan it, write and review the code, and ship it, with people making the
decisions. Every piece of work follows one loop:

```text
Conversation → Specification → Agents → Code → Shipped
   promote      approve a        claim ready   merge (a person,   Definition
   (a person)   revision         work, ask     or Autopilot when  of Done
                (people only)    when unsure   every check passes) (evidence)
```

- **Agents at work:** agents with a role, steering, a memory and standing
  responsibilities ("every weekday at 09:00, summarize yesterday in
  #product", "when an issue is opened, triage it"). Each one has an
  accountable owner. They run in Lictory with nothing to install, or as
  coding agents on your own machines.
- **Channels:** team chat with channels, threads and direct messages, and
  agents as members. What matters is promoted into a proposal, a decision or a
  discussion on the specification.
- **Work:** specifications reviewed like code (revisions, diffs, anchored
  discussions, approvals that belong to a revision, readiness checks), then
  delivery on native boards, backlogs and sprints.
- **Factory:** coding agents (Claude Code, Codex, OpenCode, Gemini CLI or a
  built-in agent) run on runners you control, each with an accountable owner,
  under a per-project autonomy policy: Assist, Build or Autopilot.
- **Code:** branches, pull requests, issues and checks from GitHub, GitLab or
  Bitbucket, linked to the work items they deliver.
- **Spaces:** knowledge pages written together and changed through reviewed
  history.
- **Intelligence:** Litto and every agent work from the context of your
  organization, projects and teams, with any AI provider you configure,
  including local models.
- **Desktop:** an app for macOS, Windows and Linux with native notifications
  and links.

Text is never permission: a message, issue or model output cannot authorize an
action, specification approvals always stay human, and an item is done when the
evidence says so, not when an agent reports it.

Self-hosted. MIT licensed. Chat, specifications, delivery and Spaces work
without AI, agents or a code host connected.

## See how it works

![QA asks a blocking question on one sentence of a specification. Product answers it by saving revision 3, QA resolves the discussion and approves, and Engineering's approval of revision 3 makes every readiness check pass](apps/docs/public/screenshots/review-flow.webp)

A question sits on the sentence it is about and blocks readiness until someone
resolves it. The answer becomes a new revision of the specification, each
approval names the revision it approves, and the specification is ready when
every readiness check passes.

### Refine the specification together

![A specification with Engineering's approval of revision 4 and four passing readiness checks](apps/docs/public/screenshots/specification-review.webp)

The specification stays in the center. The right panel shows who reviewed which
revision and the evidence behind readiness. **Ready for delivery** is separate
from **Accept revision 4 for delivery**: agreeing that the behavior is clear does
not commit the team to building it. Material edits make earlier approvals stale.

### Review changes and the delivery breakdown

![A specification pull request ready to merge after its required QA approval, with the proposed breakdown below](apps/docs/public/screenshots/reviewed-breakdown.webp)

Branches let teammates and agents propose changes without overwriting the agreed
specification. Review the resulting text and proposed child work together;
approvals and unresolved blockers gate merging. Discussions and history stay
attached to the revision or change they describe.

### Keep the agreement visible during delivery

![An accepted specification showing the current and accepted revisions alongside review evidence](apps/docs/public/screenshots/accepted-scope.webp)

Accepting a revision records what the team agreed to build. Later edits remain
reviewable, and completing work records the delivered revision. Delivery runs in
Lictory: custom work item types and statuses, ranked boards and backlogs, teams,
sprints or automatic cycles, estimates, burndown, velocity and relations.

### Write down what the team knows in Spaces

Runbooks, architecture notes and team handbooks live in spaces of nested pages,
owned by the organization, a project or a team. Several people edit a page at
once, and every published version stays in its history. A space can publish
directly or require reviewed pull requests, with approvals that go stale when
the result changes. Pages mention work items with their live status, and agents
propose page changes for people to review.

Screenshots show the application with fictional data. See the
[team guide](https://docs.lictory.com/getting-started) for the complete workflow.

## Try it on your computer

With Docker, one command starts the newest release on http://localhost with
an inbox for its email and a first administrator (evaluation only: plain HTTP,
local secrets, no backups):

```sh
curl -fsSL https://raw.githubusercontent.com/chricarp/lictory/main/deploy/try.sh | sh
```

It prints where to sign in and the `trial stop` and `trial remove` commands.
See [try Lictory](https://docs.lictory.com/self-hosting/try).

## Install on your server

Use a Linux server (amd64 or arm64) with Docker Engine 25+ and Compose 2.24+,
a host name and at least 2 GB RAM (4 GB recommended). For automatic HTTPS,
point DNS at the server and open ports 80 and 443.

```sh
curl -fsSL https://raw.githubusercontent.com/chricarp/lictory/main/deploy/get.sh | sudo sh
sudo lictory install
```

The terminal guides you through server checks, the address and certificates,
email, attachments, SSO, backups, access policy and the first administrator.
Use **↑/↓** or **j/k** to choose and **Enter** to confirm. Before applying
configuration, the installer shows a summary with secrets masked; progress and
failure logs keep long steps understandable. Re-running it preserves settings
and secrets you do not change.

SMTP or Resend enables invitations and password recovery. Attachments use an
optional S3-compatible bucket. Single sign-on supports OpenID Connect. See
[installation](https://docs.lictory.com/self-hosting/install) and
[configuration](https://docs.lictory.com/self-hosting/configuration).

### Operate from the terminal

```sh
lictory status                        # address, release, services, backups, access
lictory doctor                        # every check, with the fix for each problem
sudo lictory config set SMTP_PORT=587  # change a setting; undone if services reject it
lictory logs worker -f --tail 100     # follow a service's logs
sudo lictory backup list              # stored backups and the keys restore takes
lictory upgrade --check               # exit 10 when a newer release exists
sudo lictory upgrade                  # newest release of your configured channel
sudo lictory support-bundle           # redacted archive for a bug report
```

Every command supports `--env <name>` for multiple environments and `--help`
for its options; in bash, Tab completes them. `--yes` runs without questions;
flags or `LICTORY_<FLAG>` environment variables supply install settings. Pipes
receive plain output, `NO_COLOR=1` disables styling, and `status`, `doctor`,
`config show`, `backup list`, `upgrade --check` and `version` take `--json`.

The [terminal guide](https://docs.lictory.com/self-hosting/terminal) covers
unattended installation, reconfiguration, account recovery, rollback and restore
drills. The [command reference](https://docs.lictory.com/self-hosting/commands)
lists every option, variable and exit code, and
[troubleshooting](https://docs.lictory.com/self-hosting/troubleshooting) the
common problems.

## Run agents on your own machines

Agents that write code (Claude Code, Codex, OpenCode, Gemini CLI or the
built-in agent) run on **runners**: `lictory-runner` on a server, VPS or
laptop you control, which connects out to Lictory and runs each session in
its own worktree. **Factory → Runners → Add runner** shows the install and
register commands with a one-time token. See
[runners](https://docs.lictory.com/factory/runners).

## Work with your coding agent

Create an external agent in **Factory → Agents**: it gets a name, a scope
and, on its page, a token for your MCP client (`https://<host>/api/mcp`) and
webhooks that wake it. The agent works with your current permissions, narrowed
to its scope, and its actions read as the agent via you. For a script acting
as you, use a personal access token from **Account settings**.

For example, ask your terminal's coding agent:

> Read PAY-142 and its unresolved discussions. Propose the missing timeout
> behavior on a branch and open a pull request for Engineering and QA to review.

Agents can read specifications, search product knowledge, propose revisions and
break down delivery work through the same domain operations as the browser.
Approving, merging, resolving discussions and publishing record human decisions
and require your explicit instruction. Account security, membership and secrets
stay in the browser.

See [connecting agents](https://docs.lictory.com/integrations/agents) for setup,
example prompts and troubleshooting. This uses your MCP client's model;
Lictory's built-in **Litto** assistant and automated Intelligence checks are
optional and require a configured language model provider and organization
enablement. Choose a cloud provider such as OpenAI, Anthropic or Google Gemini,
or a self-hosted model through Ollama, vLLM or another OpenAI-compatible server.
Instance administrators configure providers in the admin console, with
`lictory ai setup` or through environment variables. See
[AI providers](docs/operations/ai-providers.md) for all supported providers and
setup instructions.

## Develop locally

Install the Bun version in `packageManager`, Node.js 24 LTS, Docker, Git and
Bash 4+ (including on macOS for the release-tooling tests).
On Windows, use WSL2. A dev container is also included.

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
settings, troubleshooting, OAuth callbacks, database migrations, daily commands and the complete
required verification sequence.

### Repository layout

| Workspace        | Purpose                                                                |
| ---------------- | ---------------------------------------------------------------------- |
| `apps/platform`  | React + Vite application with TanStack Router and Zero synchronization |
| `apps/api`       | Hono on Node.js: authentication, capabilities, MCP, files and delivery |
| `apps/worker`    | Background email, AI, code host and Slack sync, agent events, cycles   |
| `apps/marketing` | Static Next.js website at lictory.com                                  |
| `apps/docs`      | Static Fumadocs site at docs.lictory.com                               |
| `apps/desktop`   | Electron desktop app for macOS, Windows and Linux (any Lictory server) |
| `packages/core`  | Domain rules, contracts, Drizzle/PostgreSQL access and adapters        |
| `packages/zero`  | Synchronized projections, queries and mutations                        |
| `packages/ui`    | Shared UI, theme and assets                                            |

PostgreSQL is authoritative. Domain writes and browser projections update in one
transaction; Zero replicates the projections. Start with the
[documentation index](docs/README.md) and [product principles](AGENTS.md).

## Privacy

Telemetry is off by default. AI analysis, analytics, outbound email, object
storage, code hosts, Slack and external sign-in providers contact their configured services
only when enabled. Self-hosted data stays under your control; connecting an MCP
client also gives that client's agent access to the data your token permits.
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
