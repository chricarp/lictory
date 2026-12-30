# Lictory docs

Engineering rules live in [`AGENTS.md`](../AGENTS.md), product principles in
the [`lictory-product` skill](../.agents/skills/lictory-product/SKILL.md) and
terms in the [glossary](./internals/glossary.md). Read them first; these
documents build on them.

User documentation (concepts, a team guide, terminal workflows, self-hosting
and integrations) is
the documentation site in [`apps/docs`](../apps/docs/content/docs), published at
[docs.lictory.com](https://docs.lictory.com). The documents below are for
people working on Lictory and operating lictory.com.

For everyday terminal use, start with the hosted [server CLI guide](https://docs.lictory.com/self-hosting/terminal)
and [coding agent / MCP guide](https://docs.lictory.com/integrations/agents).

## Working on Lictory

- [Development runbook](./operations/development.md): setup, daily commands,
  tests and the full verification sequence
- [Contributing](../CONTRIBUTING.md): what a pull request needs
- [Agent-first SDLC plan](./operations/agent-first-sdlc.md): phased steps,
  each with its check, so agents verify their own work
- [Feature map](./internals/feature-map.md): each workspace module's route,
  browser specs and seed helpers (generated), and the command that opens it
  against a disposable database
- [The engine](./operations/engine.md): the image sessions run in, built from
  T3 Code: change it, publish it, upgrade it
- [Third-party notices](../THIRD_PARTY_NOTICES.md): bundled materials and dependency reports

## Internals

Durable concepts that are easy to misunderstand.

- [Glossary](./internals/glossary.md): the terms code, UI copy and docs use

### Before adding domain writes or synchronized entities

Read these three first:

- [Workspace synchronization and review invariants](./internals/synchronization.md)
- [Delivery model](./internals/delivery.md)
- [Capabilities, MCP and agents](./internals/capabilities.md)

### Software factory

- [The software factory](./internals/software-factory.md): channels, agents,
  agent sessions, machines, claims, autonomy policy, code hosts and the
  desktop app, and what text and agents can never do
- [The Factory](./internals/factory.md): agents (owner ∩ scope), machines,
  agent sessions, the machine protocol, leases, credential brokering and
  isolation
- [Claims, autonomy and the Definition of Done](./internals/claims.md):
  which work agents may claim, leases, agent questions, the autonomy
  policy, evidence-based Done, the dispatcher and the ports the Factory and
  Code modules implement
- [Models and money](./internals/models-and-money.md): model connections, the
  model gateway, and budgets for agents on machines
- [Agents at work](./internals/agents-at-work.md): roles, versioned steering,
  standing responsibilities, hosted agents, agent memory and remote MCP
  connectors
- [Agent events](./internals/agent-events.md): waking external agents when
  something waits on them: addressed events, identifiers-only payloads, the
  commit-safe cursor, MCP Events and bearer webhooks, egress rules and the
  organization policy
- [Code hosts](./internals/code-hosts.md): GitHub, GitLab and Bitbucket
  connections, read-only mirrors, links between code and work, verified
  webhook ingest, the outbox of writes, merge rules and the ports the
  Definition of Done, Autopilot and agent sessions use
- [Lictory Channels](./internals/channels.md): channels, threads and direct
  conversations, the conversation writer, read cursors and unread counts,
  notifications, promotion into proposals, decisions and discussions, and
  Slack sync (ownership, signatures, people mapping, the outbox)

### Core architecture, Work, Spaces and Intelligence

- [Parts](./internals/parts.md): Work & Spaces and the Factory, one or both
  per organization, where the server asks, and what turning one off does
- [The workspace shell](./internals/shell.md): the organization rail,
  sidebar sections, Home, the command palette and how modules register into
  them, reserved module routes, and the desktop app's title bar
- [Organizations, projects and teams](./internals/organization-model.md):
  what each scope owns, application roles, project roles and disciplines
- [Project access](./internals/project-access.md): members-only projects, the
  one rule that decides who reads what, and how rows, ids, agents and
  messages follow it
- [Work item lifecycle](./internals/lifecycle.md): proposals, agreed scope,
  reviewed breakdowns, delivery completion and reusable product knowledge
- [State machines](./internals/state-machines.md): where the rule for each
  status lives, the declared tables that commands, the browser and agents
  share, and the check that refuses an undeclared status
- [Languages](./internals/languages.md): how text is written and translated, which
  language each person gets, what stays English, and the Italian glossary
- [Lictory Spaces](./internals/spaces.md): spaces and pages, live drafts,
  commits and reviewed publishing, access inherited from projects and teams,
  and the collaboration service
- [Live drafts of specifications](./internals/specification-drafts.md):
  several people editing a specification line at once, and how only Save
  revision and Commit turn the shared draft into history
- [One editor for pages and Markdown](./internals/editor.md): how the rich
  editor stores Markdown without changing unedited text, references and their
  chips
- [Knowledge links](./internals/knowledge-links.md): references, citations,
  attachments, provenance, branch origins and context links between pages
  and work, who owns each and who may see them
- [Saved views](./internals/saved-views.md): a name for an item list's
  query, personal or shared with the project, who may share it and how it
  synchronizes
- [Audit log](./internals/audit.md): what is recorded, immutability,
  retention and how features record new events
- [Organization data export](./internals/data-export.md): the export job,
  what an archive contains, and the archive format and its versioning
- [Database model](./internals/database-model.md)
- [Lictory Intelligence](./internals/ai.md): model selection, reviews, Litto, Context and provider error handling
- [Notifications](./internals/notifications.md)
- [Organization branding](./internals/branding.md): logos, browser icon and
  brand color, how one color becomes readable tones, what email carries and
  what stays Lictory's
- [Account and workspace onboarding](./internals/onboarding.md): the setup
  questions, sign-in methods and account linking
- [Account deletion](./internals/account-deletion.md): anonymization, what is
  removed and kept, former members
- [Organization deletion](./internals/organization-deletion.md): scheduling by
  an owner, the locked grace period, the deletion job and what remains
- [Instance administration](./internals/instance-administration.md): instance
  administrators, the access policy (who may sign up and create
  organizations), deactivation and its history
- [Two-factor authentication and passkeys](./internals/two-factor-authentication.md):
  factors, the organization requirement and recovery
- [Private file storage and profile photos](./internals/file-storage.md)
- [Search, AI discoverability and safe social previews](./internals/discoverability.md)
- [Product analytics](./internals/analytics.md)
- [Identity and illustrations](./internals/design.md): shared artwork, product
  scenes, empty states and asset delivery
- [The desktop app](./internals/desktop.md): the Electron shell for
  self-hosted servers, its security model, the bridge with the web app,
  deep links, updates and packaging
- [Accessibility](./internals/accessibility.md): the WCAG 2.2 AA target,
  automated lint and browser checks, and known gaps

## Operations

- [Configuration reference](./operations/configuration.md): every environment
  variable, which service reads it, defaults, secrets and startup validation
- [Self-hosting](./operations/self-hosting.md): install and operate Lictory on
  your own Linux server with `get.sh` and the `lictory` command (install,
  upgrade, backup, restore, doctor)
- [Deployment and operations](./operations/deployment.md): single-server
  Docker Compose topology, worker scheduling, first launch, upgrades and rollback
- [Websites on Cloudflare](./operations/websites.md): the marketing
  website and the documentation; the `websites` environment,
  token scope, DNS, how deploys trigger and rollback
- [Existing reverse proxy, internal CA and plain HTTP](./operations/reverse-proxy.md):
  nginx and Traefik in front of the gateway, WebSockets, streaming, client
  addresses, certificates and the limits of plain HTTP
- [External and managed PostgreSQL](./operations/external-database.md): what
  makes a PostgreSQL compatible (checked by `lictory database check`), role
  setup without a superuser, degraded modes, backups and provider settings
- [Backups and recovery](./operations/recovery.md): backups, restore drills,
  database, Zero replica and worker recovery
- [Local and preview OAuth](./operations/oauth-proxy.md): fixed callbacks and
  separate production/development clients
- [AI providers](./operations/ai-providers.md): cloud and self-hosted
  language and speech-to-text models for Lictory Intelligence, configured in
  the admin console, with `lictory ai` or the environment; reaching a model
  server from containers; the connection check
- [Single sign-on](./operations/sso.md): a company OpenID Connect identity
  provider (Okta, Entra ID, Keycloak, Dex…) and SSO-only installations
- [Versions, release preparation and hotfixes](./operations/releases.md)
- [Database migrations](./operations/migrations.md)
- [Public legal notices](./operations/legal.md)
- [Repository administration and publication checks](./operations/open-source.md)
