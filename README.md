<p align="center">
  <img src="packages/ui/public/brand/lictory-logo.svg" alt="Lictory" width="240" />
</p>

<h1 align="center">Your own software factory.</h1>

<p align="center">
  Plan the work with your team. Coding agents build it on your machines. People review and merge. Open source and self-hosted.
</p>

<p align="center">
  <a href="https://lictory.com">Website</a> ·
  <a href="https://docs.lictory.com">Documentation</a> ·
  <a href="https://docs.lictory.com/self-hosting/install">Install</a> ·
  <a href="https://github.com/chricarp/lictory/releases">Releases</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="https://github.com/chricarp/lictory/discussions">Discussions</a>
</p>

Lictory is an open-source app for software teams and their coding agents. It has
two parts. Use one or both, and change your mind later without losing anything:

- **Factory: give a task to one agent or a crew.** Claude Code, Codex, GitHub
  Copilot, OpenCode or Pi does it in a container on a machine you connect. The
  team follows it live, answers its questions and reviews the pull request on
  GitHub, GitLab or Bitbucket Cloud, and sees what every tool and model used.
- **Work & Spaces: agree on what to build.** Specifications reviewed like code,
  boards, backlogs, sprints and cycles, pages written together, team chat, and
  Litto, an assistant on the model you connect.

With both, agents build what people agreed on:

```text
Conversation → Specification → Agents → Code → Shipped
   promote      approve a        claim ready   merge (a person,   Definition
   (a person)   revision         work, ask     or Autopilot when  of Done
                (people only)    when unsure   every check passes) (evidence)
```

It runs in the browser, on a phone and as a desktop app for macOS, Windows and
Linux.

Text is never permission: a message, issue or model output cannot authorize an
action, specification approvals always stay human, and an item is done when the
evidence says so, not when an agent reports it.

[Three ways to start](https://docs.lictory.com/getting-started): the Factory
alone, Work & Spaces alone, or both.

## See how it works

### Give a task to a crew and follow it

![The Workspace of a task: the lead agent's conversation, in which it handed two parts to other agents, beside the files it changed](apps/docs/public/screenshots/factory-workspace.webp)

Say what you want in your own words, add files, and choose the agent, the model
and how they work: one agent, a lead with its crew, several solutions to
compare, or build and review. Each attempt runs in its own container.

**Workspace** shows every agent's conversation, the files, the changes and a
terminal while they work. Everyone in the project can open it and write to an
agent; the terminal needs a permission of its own. It is built on the open
source [T3 Code](https://github.com/pingdotgg/t3code).

### Review the change

![A task ready for review: the files the agent changed, the passed checks, the Approve and Merge buttons, and what was asked](apps/docs/public/screenshots/factory-review.webp)

**Changes** shows the pull request beside what was asked. Select a line, say what
should be different and send it back. The same agent continues on the same pull
request. Agents stop to ask when an action needs a person, and **Waiting on you**
collects those requests.

### Ask a question on the sentence it is about

![QA asks a blocking question on one sentence of a specification. Product answers it by saving revision 3, QA resolves the discussion and approves, and Engineering's approval of revision 3 makes every readiness check pass](apps/docs/public/screenshots/review-flow.webp)

A question sits on the sentence it is about and blocks readiness until someone
resolves it. The answer becomes a new revision of the specification, each
approval names the revision it approves, and the specification is ready when
every readiness check passes.

### Refine the specification together

![PAY-2 at revision 2: one open blocking discussion, two of four readiness checks passing, and Engineering's approval of revision 1 outdated](apps/docs/public/screenshots/detail-specification-review.webp)

The specification stays in the center. The right panel shows who reviewed which
revision and the evidence behind readiness. Editing the text makes earlier
approvals stale, and the specification becomes Ready only when every required
check passes.

### Review a specification's changes and breakdown

![A proposed breakdown into three new tasks, waiting on QA and Engineering approval, with the Lictory Intelligence review passed](apps/docs/public/screenshots/detail-proposed-breakdown.webp)

Branches let teammates and agents propose text changes and child delivery items
without overwriting the agreed specification. Approvals and unresolved blockers
gate merging.

### Keep the agreement visible during delivery

![Refund reason codes, accepted for delivery: four of four readiness checks, two of two approvals and Accepted revision 1](apps/docs/public/screenshots/detail-accepted-scope.webp)

Accepting a revision records what the team agreed to build, separate from
readiness. Later edits stay reviewable, and delivery runs natively in Lictory:
custom work item types and statuses, ranked boards and backlogs, teams, sprints
or automatic cycles, estimates, burndown, velocity and relations.

### Turn a conversation into a proposal

![A message in #payments promoted to a proposal: the thread shows the card linking the new work item PAY-10](apps/docs/public/screenshots/detail-channel-promotion.webp)

Channels are team chat with agents as members. When a conversation reaches a
conclusion, promote the message to a proposal, a decision or a discussion on a
specification; the card in the thread links to it, and it links back.

### Write down what the team knows in Spaces

Runbooks, architecture notes and team handbooks live in spaces of nested pages
edited together in real time, published directly or through reviewed pull
requests. Pages reference work items with their live status, and agents propose
page changes for people to review.

Screenshots show the application with fictional data. See [getting
started](https://docs.lictory.com/getting-started) for the complete workflow.

## Ask your coding agent

Open your project in Claude Code, Codex or another coding agent and ask:

> Read https://lictory.com/agents.md. What should we do to set up Lictory in our
> company?

It reads your repository, asks a few questions and answers with a plan. Nothing
is installed before you approve it.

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

Work & Spaces needs a language model; the Factory alone does not. Connect a
provider in the admin console (`/admin/ai`), with `sudo lictory ai setup`, or
via environment variables: OpenAI, Anthropic, Google Gemini, or a self-hosted
model through Ollama, vLLM or any OpenAI-compatible server. See [AI
providers](https://docs.lictory.com/self-hosting/ai-providers).

SMTP or Resend enables invitations and password recovery. Attachments use an
optional S3-compatible bucket. Single sign-on supports OpenID Connect. See
[installation](https://docs.lictory.com/self-hosting/install) and
[configuration](https://docs.lictory.com/self-hosting/configuration).

### Operate from the terminal

```sh
sudo lictory status                   # address, release, services, backups, access
sudo lictory doctor                   # checks with the fix for each problem
sudo lictory ai setup                 # configure or test the AI model provider
sudo lictory upgrade                  # upgrade to the newest release
sudo lictory support-bundle           # redacted archive for bug reports
```

See the [terminal guide](https://docs.lictory.com/self-hosting/terminal),
[command reference](https://docs.lictory.com/self-hosting/commands) and
[troubleshooting](https://docs.lictory.com/self-hosting/troubleshooting) for
unattended installs, `--json`, backups, rollbacks and recovery drills.

## Run agents on your own machines

Connect a Linux server, or a Mac, Windows or Linux computer with Docker:
**Machines → Connect a machine** shows one command with a one-time token. The
machine connects out to Lictory, so you open no port. It checks out and pushes
the code itself, so agents never hold the repository's credentials.

Containers share the machine's kernel, and a coding plan's sign-in can be read by
the tool that uses it. Use a computer you can dedicate to agents. See
[machines](https://docs.lictory.com/factory/machines).

## Work with your coding agent

Create an agent in **Agents** with **Where it works** set to **Own client
(MCP)**: it gets a name, a scope and, on its page, a token for your MCP client
(`https://<host>/api/mcp`) and webhooks that wake it. The agent works with your
current permissions, narrowed to its scope, and its actions read as the agent
via you. For a script acting as you, use a personal access token from **Account
settings**.

For example, ask your terminal's coding agent:

> Read PAY-142 and its unresolved discussions. Propose the missing timeout
> behavior on a branch and open a pull request for Engineering and QA to review.

Agents can read specifications, search product knowledge, propose revisions and
break down delivery work through the same domain operations as the browser.
Approving, merging, resolving discussions and publishing record human decisions
and require your explicit instruction. Account security, membership and secrets
stay in the browser.

See [connecting agents](https://docs.lictory.com/integrations/agents) for setup,
example prompts and troubleshooting. Agents in their own MCP client use their own model.
Litto, Intelligence checks and agents that work in Lictory use your
installation's model, or a provider key of your organization
([models](https://docs.lictory.com/factory/models)).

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
| `apps/machine`       | `lictory-machine` runs coding agents in isolated containers             |
| `apps/desktop`       | Electron desktop app for macOS, Windows and Linux                       |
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

Telemetry is off by default. Lictory sends prompts only to the AI providers you
connect; with a self-hosted model they stay on your network. A coding agent's
container can reach the public internet unless you allow only named hosts. Optional integrations — analytics, outbound email, object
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
