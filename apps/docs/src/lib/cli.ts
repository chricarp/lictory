// The `lictory` command-line interface for self-hosted installations
// (deploy/bin/lictory; the full reference is docs/operations/self-hosting.md).
//
// Shared snippets for <Cli> and <CliReference>. The complete option tables
// in self-hosting/commands.mdx are checked against the installed help.

/** Downloads and installs the `lictory` command on the server. */
export const bootstrap =
  "curl -fsSL https://raw.githubusercontent.com/chricarp/lictory/main/deploy/get.sh | sudo sh";

export const commands = {
  install: {
    usage: "sudo lictory install",
    summary:
      "Install Lictory, step by step: checks the host, asks for the address, services and access policy (or takes flags with --yes), starts the first release and creates the first administrator. Re-running it changes only what you change.",
  },
  "install-plan": {
    usage: "sudo lictory install --plan --json",
    summary:
      "Check unattended settings and host requirements without installing. Report missing values and changed setting names.",
  },
  "ai-setup": {
    usage: "sudo lictory ai setup",
    summary:
      "Connect a language model (and optional dictation provider) interactively or with --yes flags, test it and save it encrypted.",
  },
  "ai-status": {
    usage: "sudo lictory ai status [--json]",
    summary:
      "Show the configured language and dictation providers and where they are set (admin console or environment).",
  },
  "ai-check": {
    usage: "sudo lictory ai check [--json]",
    summary:
      "Send synthetic requests through structured output, tool calls and dictation; exits 1 when no model is connected or a check fails.",
  },
  "ai-providers": {
    usage: "sudo lictory ai providers",
    summary: "List every supported language and dictation provider identifier.",
  },
  "admin-setup": {
    usage: "sudo lictory admin setup",
    summary:
      "Create the first instance administrator and their organization, when install did not (for example with --yes).",
  },
  "admin-grant": {
    usage: "sudo lictory admin grant <email>",
    summary:
      "Make an existing account an instance administrator; revoke removes it. Works when nobody can sign in.",
  },
  "admin-create-user": {
    usage: "sudo lictory admin create-user <email> --name <name>",
    summary:
      "Create an account with a verified email, optionally an administrator (--admin) or a member of an organization (--organization <handle>).",
  },
  "admin-set-password": {
    usage: "sudo lictory admin set-password <email>",
    summary:
      "Set a new password for an account and sign it out everywhere; deactivate and reactivate block or restore sign-in.",
  },
  version: {
    usage: "sudo lictory version [--json]",
    summary:
      "The release of the host tools and of every environment on the server, with its channel.",
  },
  status: {
    usage: "sudo lictory status [--json]",
    summary:
      "Active version, release channel, the health of each service and the access policy.",
  },
  doctor: {
    usage: "sudo lictory doctor [--json]",
    summary:
      "Check the host, configuration, AI model, DNS, certificates, backups and replication, with what to fix. Sends no alerts.",
  },
  "database-check": {
    usage: "sudo lictory database check [--json]",
    summary:
      "Check the database against Lictory's requirements (version, logical replication, roles, slots, TLS, direct connection, collation, event triggers), with the fix for each gap. Also runs before migrating an external database.",
  },
  "database-setup": {
    usage: "sudo lictory database setup",
    summary:
      "Create Lictory's roles and databases on an external PostgreSQL, with an administrator connection used once and never stored. No superuser needed.",
  },
  config: {
    usage: "sudo lictory config set <KEY=value>",
    summary:
      "Show (secrets masked), change or edit the settings and restart the services; a change they reject is undone. config apply applies a hand edit of .env.",
  },
  upgrade: {
    usage: "sudo lictory upgrade [version]",
    summary:
      "Move to the channel's newest release, or an exact newer version: verified digests, backup, migrations, then activation. --check only reports whether one exists (exit 10).",
  },
  rollback: {
    usage: "sudo lictory rollback",
    summary:
      "Switch back to the previously activated release. Database migrations stay applied.",
  },
  backup: {
    usage: "sudo lictory backup",
    summary:
      "Take a database backup now, encrypted when a backup key is configured. An external database is backed up by its provider.",
  },
  "backup-list": {
    usage: "sudo lictory backup list [--json]",
    summary:
      "The stored backups in the configured target, newest first: daily, weekly, monthly, manual and pre-deploy, with the key to restore each.",
  },
  restore: {
    usage: "sudo lictory restore <identity-file|none> [latest|<key>|<file>]",
    summary:
      "Restore the database from a backup (the newest by default), keeping a copy of the current data; --drill restores into a scratch database. An external database uses its provider's point-in-time recovery.",
  },
  logs: {
    usage: "sudo lictory logs [service] [-f] [--tail N] [--since 2h]",
    summary:
      "Logs of every service, or of one (proxy, api, worker, collaboration, zero-cache, and postgres unless the database is external).",
  },
  "support-bundle": {
    usage: "sudo lictory support-bundle [--since 24h]",
    summary:
      "Collect a redacted diagnostic archive. Inspect logs for private data before sharing.",
  },
  uninstall: {
    usage: "sudo lictory uninstall [--purge]",
    summary:
      "Stop services and timers. Use --purge only to delete local data and settings permanently.",
  },
  "registry-login": {
    usage: "sudo lictory registry-login --username <user>",
    summary:
      "Store a registry token (read from standard input) when release images are private.",
  },
} as const;

export type CliCommand = keyof typeof commands | "bootstrap";
