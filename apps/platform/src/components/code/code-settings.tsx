import { useId, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  CircleAlert,
  CircleCheck,
  FolderGit2,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  CodeConnectionEntity,
  CodeRepositoryEntity,
} from "@lictory/core/code/entities";
import type { DocsPage } from "@lictory/core/lib/docs-links";
import { relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { CommandBlock, CopyValue } from "@lictory/ui/command-block";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input } from "@lictory/ui/input";
import { Badge } from "@lictory/ui/primitives";
import { Heading } from "@lictory/ui/heading";
import { StatusChip } from "@lictory/ui/status-chip";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  LearnMore,
  ReadOnlyNotice,
  SettingsBody,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { isLocalAddress } from "@lictory/platform/lib/local-address";
import {
  message,
  hostLabels as providerLabels,
  visibilityWords,
  webhookRefusal,
} from "@lictory/platform/components/code/parts";
import { msg, tr, trServer, type Message } from "@lictory/core/i18n/text";

// Organization settings → Code hosts. Administrators connect GitHub, GitLab
// or Bitbucket; credentials go to the server once, are verified there,
// stored encrypted and never shown again. Project administrators choose
// which repositories serve their projects.

type Provider = keyof typeof providerLabels;
type AuthKind = "github_app" | "token" | "oauth_consumer";

type Connected = {
  connectionId: string;
  accountLabel: string;
  webhookUrl: string;
  webhookSecret?: string;
};

export function CodeHostSettings() {
  const { isAdmin, projects, canManage } = useWorkspace();
  const { connections, repositories } = useCodeHosts();
  const [connecting, setConnecting] = useState<{
    replace?: CodeConnectionEntity;
  } | null>(null);
  const [webhook, setWebhook] = useState<Connected | null>(null);
  const linkable = projects.filter(
    (p) =>
      !p.archivedAt &&
      canManage(p.id) &&
      !repositories.some(
        (r) => r.provider === "lictory" && r.projectIds.includes(p.id),
      ),
  );
  return (
    <>
      <SettingsSection
        id="code-hosts"
        icon={<FolderGit2 />}
        title={tr("Code hosts")}
        description={tr(
          "Pull requests and commits that name an item’s key link to it.",
        )}
        learnMore="codeHosts"
        action={
          isAdmin && !connecting ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setConnecting({})}
            >
              <Plus className="size-3.5" /> {tr("Connect a host")}
            </Button>
          ) : undefined
        }
      >
        {connecting && (
          <ConnectForm
            replace={connecting.replace}
            onDone={(result) => {
              setConnecting(null);
              if (result?.webhookSecret) setWebhook(result);
            }}
          />
        )}
        {webhook && (
          <WebhookDetails result={webhook} onClose={() => setWebhook(null)} />
        )}
        <SettingsList
          isEmpty={connections.length === 0}
          empty={tr("No code host is connected yet.")}
        >
          {connections.map((c) => (
            <ConnectionRow
              key={c.id}
              connection={c}
              repositories={repositories.filter((r) => r.connectionId === c.id)}
              canEdit={isAdmin}
              linkable={linkable}
              onReplace={() => setConnecting({ replace: c })}
              onWebhook={setWebhook}
              webhookShown={webhook?.connectionId === c.id}
            />
          ))}
        </SettingsList>
      </SettingsSection>
      {!isAdmin && (
        <ReadOnlyNotice>
          {tr(
            "Only organization administrators connect code hosts; project administrators link repositories.",
          )}
        </ReadOnlyNotice>
      )}
    </>
  );
}

function Copyable({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid min-w-0 gap-1 text-[13px]">
      <span className="text-xs text-muted-foreground">{label}</span>
      <CopyValue label={label} value={value} />
    </div>
  );
}

// A host on the internet delivers nothing to an address of this computer or
// a private network.
function OutOfReach({
  connection,
  address,
}: {
  connection: CodeConnectionEntity;
  address: string;
}) {
  if (
    connection.lastWebhookAt ||
    !isLocalAddress(address) ||
    isLocalAddress(connection.baseUrl)
  )
    return null;
  const host = providerLabels[connection.provider];
  return (
    <p className="flex items-start gap-1.5 text-xs leading-5 text-warning">
      <CircleAlert aria-hidden className="mt-[3px] size-3.5 shrink-0" />
      <span>
        {tr(
          "{host} cannot reach {address} from the internet. Until Lictory has a public address, it reads your repositories every ten minutes instead.",
          { host, address: new URL(address).host },
        )}
      </span>
    </p>
  );
}

function WebhookDetails({
  result,
  onClose,
}: {
  result: Connected;
  onClose: () => void;
}) {
  const { connections } = useCodeHosts();
  const connection = connections.find((c) => c.id === result.connectionId);
  return (
    <SettingsBody className="space-y-3 border-b bg-muted/40">
      <div className="flex items-start gap-2">
        <p className="flex-1 text-[13px] font-medium">
          {tr(
            "Add this webhook on the host now: the secret is shown only once.",
          )}
        </p>
        <Button
          size="icon"
          variant="ghost"
          aria-label={tr("Close")}
          onClick={onClose}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      <Copyable label={tr("Webhook URL")} value={result.webhookUrl} />
      {connection && (
        <OutOfReach connection={connection} address={result.webhookUrl} />
      )}
      {result.webhookSecret && (
        <Copyable label={tr("Webhook secret")} value={result.webhookSecret} />
      )}
      {connection ? (
        <>
          <p className="text-xs leading-5 text-muted-foreground">
            {webhookWhere(connection.provider, connection.authKind)}
          </p>
          <WebhookSettings provider={connection.provider} />
        </>
      ) : (
        <p className="text-xs">
          <LearnMore page="codeHostWebhook">
            {tr("How to add the webhook")}
          </LearnMore>
        </p>
      )}
    </SettingsBody>
  );
}

function ConnectionRow({
  connection,
  repositories,
  canEdit,
  linkable,
  onReplace,
  onWebhook,
  webhookShown,
}: {
  // Its webhook is shown above, with the secret.
  webhookShown: boolean;
  connection: CodeConnectionEntity;
  repositories: CodeRepositoryEntity[];
  canEdit: boolean;
  linkable: { id: string; name: string }[];
  onReplace: () => void;
  onWebhook: (result: Connected) => void;
}) {
  const { organization } = useWorkspace();
  const refusal = webhookRefusal(connection);
  const address = `${window.location.origin}${connection.webhookPath}`;
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [linking, setLinking] = useState(false);
  const run = async (name: string, input: Record<string, unknown>) => {
    setError(undefined);
    try {
      return await callCapability<Connected>(name, {
        organizationId: organization.id,
        connectionId: connection.id,
        ...input,
      });
    } catch (e) {
      setError(message(e));
      return undefined;
    }
  };
  return (
    <div className="space-y-3 px-5 py-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        {/* The default name is the host and the account; say each once. */}
        <span className="font-medium">
          {connection.name ===
          `${providerLabels[connection.provider]} ${connection.accountLabel}`
            ? providerLabels[connection.provider]
            : connection.name}
        </span>
        <span className="text-muted-foreground">
          {tr("as {account}", {
            account: trServer(connection.accountLabel),
          })}
        </span>
        {connection.status === "active" ? (
          <StatusChip tone="success" icon={<CircleCheck />}>
            {tr("Connected")}
          </StatusChip>
        ) : (
          <StatusChip tone="danger" icon={<CircleAlert />}>
            {tr("Needs attention")}
          </StatusChip>
        )}
        {canEdit && (
          <span className="ml-auto flex flex-wrap gap-1">
            {confirming ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirming(false)}
                >
                  {tr("Cancel")}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await run("disconnectCodeHost", {});
                    setConfirming(false);
                  }}
                >
                  {tr("Disconnect")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const result = await run("rotateCodeHostWebhookSecret", {});
                    if (result) onWebhook(result);
                  }}
                >
                  {tr("New webhook secret")}
                </Button>
                <Button size="sm" variant="secondary" onClick={onReplace}>
                  {tr("Replace credential")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setConfirming(true)}
                >
                  {tr("Disconnect…")}
                </Button>
              </>
            )}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{connection.baseUrl}</span>
        {" · "}
        {connection.lastWebhookAt
          ? tr("last webhook {time}", {
              time: relativeTime(connection.lastWebhookAt),
            })
          : tr("no webhook received yet")}
      </p>
      {refusal && (
        <p className="text-xs text-destructive">
          {tr("Webhook delivery refused {time}: {reason}", {
            time: relativeTime(refusal.at),
            reason: refusal.text,
          })}
        </p>
      )}
      {connection.longLivedCredential && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>
            {tr("Uses a stored token, which agent sessions receive as is.")}
          </span>
        </p>
      )}
      {confirming && (
        <p className="text-xs text-muted-foreground">
          {tr(
            "Unsent changes are canceled. History stays and returns if you reconnect the same account.",
          )}
        </p>
      )}
      {connection.lastError && (
        <p className="text-xs text-destructive">
          {trServer(connection.lastError)}
        </p>
      )}
      {canEdit && !webhookShown && (
        <>
          <Copyable label={tr("Webhook URL")} value={address} />
          <OutOfReach connection={connection} address={address} />
          {!connection.lastWebhookAt && (
            <Collapsible>
              <CollapsibleTrigger className="rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground">
                {tr("How to add the webhook")}
              </CollapsibleTrigger>
              <CollapsiblePanel className="mt-1.5 space-y-2">
                <p className="text-xs leading-5 text-muted-foreground">
                  {webhookWhere(connection.provider, connection.authKind)}{" "}
                  {tr("Lost the secret? Choose New webhook secret.")}{" "}
                  <LearnMore page="codeHostWebhook" />
                </p>
                <WebhookSettings provider={connection.provider} />
              </CollapsiblePanel>
            </Collapsible>
          )}
        </>
      )}
      <MyLogin connection={connection} />
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <Heading className="text-xs font-medium text-muted-foreground">
            {tr("Repositories")}
          </Heading>
          {linkable.length > 0 && !linking && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => setLinking(true)}
            >
              <Plus className="size-3.5" /> {tr("Link a repository")}
            </Button>
          )}
        </div>
        {linking && (
          <LinkRepository
            connection={connection}
            projects={linkable}
            onDone={() => setLinking(false)}
          />
        )}
        {repositories.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {tr("No repository serves a project yet.")}
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {repositories.map((r) => (
              <RepositoryRow
                key={r.id}
                repository={r}
                shared={repositories
                  .filter((other) => other.id !== r.id)
                  .flatMap((other) => other.projectIds)}
              />
            ))}
          </ul>
        )}
      </div>
      <InlineError>{error}</InlineError>
    </div>
  );
}

// `shared`: projects another repository serves too, where a project
// administrator chooses which one agent sessions work in.
function RepositoryRow({
  repository,
  shared,
}: {
  repository: CodeRepositoryEntity;
  shared: string[];
}) {
  const { organization, projects, directory, canManage } = useWorkspace();
  const [error, setError] = useState<string>();
  const call = async (name: string, input: Record<string, unknown>) => {
    setError(undefined);
    try {
      await callCapability(name, {
        organizationId: organization.id,
        repositoryId: repository.id,
        ...input,
      });
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <li className="space-y-1 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <a
          href={repository.webUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline"
        >
          {repository.fullName} <ArrowUpRight className="size-3" />
        </a>
        {repository.projectIds.map((id) => {
          const project = projects.find((p) => p.id === id);
          if (!project && !directory.projects.some((p) => p.id === id))
            return null;
          return (
            <Badge key={id} tone="info">
              {project?.name ?? tr("Archived project")}
              {project && canManage(project.id) && (
                <button
                  type="button"
                  aria-label={tr("Stop using {repository} in {project}", {
                    repository: repository.fullName,
                    project: project.name,
                  })}
                  className="-mr-1 rounded-sm p-0.5 hover:bg-foreground/10"
                  onClick={() =>
                    call("unlinkCodeRepository", { projectId: id })
                  }
                >
                  <X className="size-2.5" />
                </button>
              )}
            </Badge>
          );
        })}
        {repository.projectIds.map((id) => {
          const project = projects.find((p) => p.id === id);
          if (!project) return null;
          const isDefault = repository.defaultForProjectIds.includes(id);
          if (isDefault)
            return (
              <Badge key={`default-${id}`} tone="good">
                {tr("Agents work here in {project}", { project: project.name })}
              </Badge>
            );
          if (!shared.includes(id) || !canManage(project.id)) return null;
          return (
            <Button
              key={`default-${id}`}
              size="sm"
              variant="ghost"
              onClick={() =>
                call("setDefaultCodeRepository", {
                  projectId: id,
                  repositoryId: repository.id,
                })
              }
            >
              {tr("Make {project}'s default for agents", {
                project: project.name,
              })}
            </Button>
          );
        })}
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          aria-label={tr("Refresh {repository} now", {
            repository: repository.fullName,
          })}
          onClick={() => call("syncCodeRepository", {})}
        >
          <RefreshCw className="size-3.5" /> {tr("Refresh")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {repository.lastSyncedAt
          ? tr("Read {time}", { time: relativeTime(repository.lastSyncedAt) })
          : tr("Reading its history…")}
        {" · "}
        {tr("default branch {branch}", { branch: repository.defaultBranch })}
      </p>
      {repository.lastSyncError && (
        <p className="text-xs text-destructive">
          {trServer(repository.lastSyncError)}
        </p>
      )}
      <InlineError>{error}</InlineError>
    </li>
  );
}

function MyLogin({ connection }: { connection: CodeConnectionEntity }) {
  const { organization, userId } = useWorkspace();
  const { identities } = useCodeHosts();
  const mine = identities.find(
    (i) => i.connectionId === connection.id && i.userId === userId,
  );
  const [login, setLogin] = useState(mine?.login ?? "");
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(undefined);
        try {
          await callCapability("setCodeHostLogin", {
            organizationId: organization.id,
            connectionId: connection.id,
            login: login.trim() || null,
          });
          setSaved(true);
          setTimeout(() => setSaved(false), 1500);
        } catch (err) {
          setError(message(err));
        }
      }}
    >
      <label className="grid min-w-48 flex-1 gap-1 text-xs text-muted-foreground">
        {tr("Your {host} login (for “Mine” and “Review requested”)", {
          host: providerLabels[connection.provider],
        })}
        <Input
          value={login}
          onChange={(e) => setLogin(e.target.value)}
          placeholder={tr("e.g. octocat")}
          className="h-8 text-[13px]"
          maxLength={100}
        />
      </label>
      <Button size="sm" type="submit">
        {saved ? tr("Saved") : tr("Save")}
      </Button>
      <InlineError>{error}</InlineError>
    </form>
  );
}

type HostRepository = {
  externalId: string;
  fullName: string;
  defaultBranch: string;
  visibility: keyof typeof visibilityWords;
  archived: boolean;
  projectIds: string[];
};

function LinkRepository({
  connection,
  projects,
  onDone,
}: {
  connection: CodeConnectionEntity;
  projects: { id: string; name: string }[];
  onDone: () => void;
}) {
  const { organization } = useWorkspace();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<HostRepository[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const search = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setFound(
        await callCapability<HostRepository[]>("listCodeHostRepositories", {
          organizationId: organization.id,
          connectionId: connection.id,
          query: query.trim() || undefined,
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <Input
          aria-label={tr("Find a repository")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("Find a repository, or type owner/name")}
          className="h-8 flex-1 text-[13px]"
        />
        <Button size="sm" variant="secondary" type="submit" disabled={busy}>
          {busy ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Search className="size-3.5" />
          )}
          {tr("Search")}
        </Button>
      </form>
      {found && (
        <ul
          aria-label={tr("Repositories on the host")}
          className="max-h-56 overflow-y-auto rounded-md border bg-card"
        >
          {found.length === 0 && (
            <li className="px-3 py-2 text-xs text-muted-foreground">
              {tr("No repository with that name.")}
            </li>
          )}
          {found.map((r) => (
            <li key={r.externalId}>
              <label className="flex cursor-default items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-muted">
                <input
                  type="radio"
                  name={`repository-${connection.id}`}
                  checked={chosen === r.fullName}
                  onChange={() => setChosen(r.fullName)}
                />
                <span className="min-w-0 flex-1 truncate">{r.fullName}</span>
                <span className="text-xs text-muted-foreground">
                  {tr(visibilityWords[r.visibility])}
                  {r.archived && ` · ${tr("archived")}`}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <DropdownSelect
          aria-label={tr("Project")}
          value={projectId}
          onValueChange={setProjectId}
          size="sm"
        >
          {projects.map((p) => (
            <DropdownSelectOption key={p.id} value={p.id}>
              {p.name}
            </DropdownSelectOption>
          ))}
        </DropdownSelect>
        <Button
          size="sm"
          disabled={!(chosen || query.includes("/")) || !projectId}
          onClick={async () => {
            setError(undefined);
            try {
              await callCapability("linkCodeRepository", {
                organizationId: organization.id,
                connectionId: connection.id,
                repository: chosen || query.trim(),
                projectId,
              });
              onDone();
            } catch (e) {
              setError(message(e));
            }
          }}
        >
          {tr("Link to project")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {tr("Cancel")}
        </Button>
      </div>
      <InlineError>{error}</InlineError>
    </div>
  );
}

const authChoices: Record<Provider, { value: AuthKind; label: Message }[]> = {
  github: [
    { value: "github_app", label: msg("GitHub App") },
    { value: "token", label: msg("Fine-grained token") },
  ],
  gitlab: [{ value: "token", label: msg("Access token") }],
  bitbucket: [
    { value: "token", label: msg("Access or API token") },
    { value: "oauth_consumer", label: msg("OAuth consumer") },
  ],
};

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="grid gap-1 text-[13px]">
      {label}
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

function ConnectForm({
  replace,
  onDone,
}: {
  replace?: CodeConnectionEntity;
  onDone: (result?: Connected) => void;
}) {
  const { organization } = useWorkspace();
  const [provider, setProvider] = useState<Provider>(
    replace?.provider ?? "github",
  );
  const [authKind, setAuthKind] = useState<AuthKind>(
    replace?.authKind ?? "github_app",
  );
  const [baseUrl, setBaseUrl] = useState(replace?.baseUrl ?? "");
  const [name, setName] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const errorId = useId();
  const [busy, setBusy] = useState(false);
  // A refusal is about the credential: its fields turn red and point at the
  // message, like a sign-up field does, not only a red line below the form.
  const field = (key: string) => ({
    value: fields[key] ?? "",
    onChange: (e: { target: { value: string } }) =>
      setFields((f) => ({ ...f, [key]: e.target.value })),
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  });
  // Another host or sign-in method starts a fresh form: the previous host's
  // address and its error say nothing about this one.
  const chooseProvider = (next: Provider) => {
    setProvider(next);
    setAuthKind(authChoices[next][0]!.value);
    setBaseUrl("");
    setFields({});
    setError(undefined);
  };
  const cloud = {
    github: "https://github.com",
    gitlab: "https://gitlab.com",
    bitbucket: "https://bitbucket.org",
  }[provider];
  return (
    <SettingsBody className="border-b bg-muted/40">
      <form
        className="grid gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(undefined);
          try {
            const result = await callCapability<Connected>("connectCodeHost", {
              organizationId: organization.id,
              provider,
              authKind,
              baseUrl,
              name: name || undefined,
              connectionId: replace?.id,
              credential: fields,
            });
            setFields({});
            onDone(result);
          } catch (err) {
            setError(message(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {!replace && (
          <Segmented
            aria-label={tr("Code host")}
            value={provider}
            onValueChange={chooseProvider}
            className="w-fit"
          >
            {(Object.keys(providerLabels) as Provider[]).map((p) => (
              <SegmentedItem key={p} value={p}>
                {providerLabels[p]}
              </SegmentedItem>
            ))}
          </Segmented>
        )}
        {authChoices[provider].length > 1 && (
          <Segmented
            aria-label={tr("Authentication")}
            value={authKind}
            onValueChange={(v) => {
              setAuthKind(v);
              setFields({});
              setError(undefined);
            }}
            className="w-fit"
          >
            {authChoices[provider].map((c) => (
              <SegmentedItem key={c.value} value={c.value}>
                {tr(c.label)}
              </SegmentedItem>
            ))}
          </Segmented>
        )}
        <SetupInstructions provider={provider} authKind={authKind} />
        {!replace && (
          <>
            <Field
              label={tr("Host address")}
              hint={tr("Leave empty for {address}", { address: cloud })}
            >
              <Input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={
                  provider === "bitbucket"
                    ? "https://bitbucket.org"
                    : "https://"
                }
                className="h-9 text-[13px]"
              />
            </Field>
            <Field label={tr("Name (optional)")}>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr("Defaults to the host and account")}
                className="h-9 text-[13px]"
                maxLength={120}
              />
            </Field>
          </>
        )}
        {provider === "github" && authKind === "github_app" ? (
          <>
            <Field label={tr("App ID")}>
              <Input
                {...field("appId")}
                required
                className="h-9 text-[13px]"
                inputMode="numeric"
              />
            </Field>
            <Field
              label={tr("Installation ID")}
              hint={tr(
                "From the installation’s address: …/installations/12345678",
              )}
            >
              <Input
                {...field("installationId")}
                required
                className="h-9 text-[13px]"
                inputMode="numeric"
              />
            </Field>
            <Field label={tr("Private key")} hint={tr("The whole .pem file")}>
              <textarea
                {...field("privateKey")}
                required
                rows={4}
                spellCheck={false}
                className="rounded-md border border-input bg-background px-3 py-2 font-mono text-xs aria-invalid:border-destructive/70"
                placeholder="-----BEGIN RSA PRIVATE KEY-----"
              />
            </Field>
          </>
        ) : provider === "bitbucket" && authKind === "oauth_consumer" ? (
          <>
            <Field label={tr("Consumer key")}>
              <Input {...field("key")} required className="h-9 text-[13px]" />
            </Field>
            <Field label={tr("Consumer secret")}>
              <Input
                {...field("secret")}
                required
                type="password"
                autoComplete="off"
                className="h-9 text-[13px]"
              />
            </Field>
          </>
        ) : (
          <>
            {provider === "bitbucket" && (
              <Field
                label={tr("Atlassian account email (API tokens only)")}
                hint={tr(
                  "Leave empty for a repository, project or workspace access token.",
                )}
              >
                <Input
                  {...field("email")}
                  type="email"
                  className="h-9 text-[13px]"
                />
              </Field>
            )}
            <Field label={tr("Token")}>
              <Input
                {...(provider === "bitbucket" && fields.email
                  ? field("apiToken")
                  : field("token"))}
                required
                type="password"
                autoComplete="off"
                className="h-9 text-[13px]"
              />
            </Field>
          </>
        )}
        <InlineError id={errorId}>{error}</InlineError>
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="size-3.5 animate-spin" />}
            {replace ? tr("Verify and replace") : tr("Verify and connect")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onDone()}>
            {tr("Cancel")}
          </Button>
        </div>
      </form>
    </SettingsBody>
  );
}

// The webhook settings each host's form asks for, in its own words and
// order, one per line: a person ticks them off (or copies them) instead of
// picking ten events out of a sentence.
const webhookSettings: Record<Provider, string> = {
  github: [
    "Content type: application/json",
    "SSL verification: Enable",
    "Which events: Let me select individual events",
    "  Check runs",
    "  Check suites",
    "  Issue comments",
    "  Issues",
    "  Pull request review threads",
    "  Pull request reviews",
    "  Pull requests",
    "  Pushes",
    "  Repository",
    "  Statuses",
  ].join("\n"),
  gitlab: [
    "Trigger:",
    "  Push events (all branches)",
    "  Comments",
    "  Issues events",
    "  Merge request events",
    "  Job events",
    "  Pipeline events",
    "Enable SSL verification",
  ].join("\n"),
  bitbucket: [
    "Status: Active",
    "Triggers: Choose from a full list of triggers",
    "  Repository: Push",
    "  Repository: Build status created (repo:commit_status_created)",
    "  Repository: Build status updated (repo:commit_status_updated)",
    "  Pull Request: every trigger",
    "  Issue: every trigger",
  ].join("\n"),
};

function webhookWhere(provider: Provider, authKind: AuthKind) {
  if (provider === "github" && authKind === "github_app")
    return tr(
      "On the GitHub App (Settings → Developer settings → GitHub Apps → Edit): under General → Webhook, tick Active and set this URL and secret; under Permissions & events, subscribe to the events below.",
    );
  if (provider === "github")
    return tr(
      "Organization settings → Webhooks → Add webhook (needs an organization owner); on a personal account, each repository’s Settings → Webhooks. Payload URL and secret as shown.",
    );
  if (provider === "gitlab")
    return tr(
      "Group or Project → Settings → Webhooks → Add new webhook, with this URL and the secret as its Secret token.",
    );
  return tr(
    "In each repository: Repository settings → Webhooks → Add webhook, with this URL and secret.",
  );
}

// The webhook's settings as one block to copy or tick off.
function WebhookSettings({ provider }: { provider: Provider }) {
  return (
    <CommandBlock
      label={tr("{host} webhook settings", {
        host: providerLabels[provider],
      })}
      copyLabel={tr("Copy the {host} webhook settings", {
        host: providerLabels[provider],
      })}
    >
      {webhookSettings[provider]}
    </CommandBlock>
  );
}

// What to create on each host is on the documentation page; a GitHub App
// subscribes to its events when it is created, so their list comes along.
const setupPages: Record<Provider, Partial<Record<AuthKind, DocsPage>>> = {
  github: { github_app: "githubApp", token: "githubToken" },
  gitlab: { token: "gitlabToken" },
  bitbucket: { token: "bitbucketToken", oauth_consumer: "bitbucketOAuth" },
};

function SetupInstructions({
  provider,
  authKind,
}: {
  provider: Provider;
  authKind: AuthKind;
}) {
  return (
    <div className="grid gap-2">
      <p className="text-xs">
        <LearnMore page={setupPages[provider][authKind] ?? "codeHosts"}>
          {tr("How to set up {host}", {
            host: providerLabels[provider],
          })}
        </LearnMore>
      </p>
      {provider === "github" && authKind === "github_app" && (
        <WebhookSettings provider={provider} />
      )}
    </div>
  );
}
