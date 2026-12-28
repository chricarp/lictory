import { useCallback, useEffect, useId, useState } from "react";
import { Pause, Play, Plug, RefreshCw, Trash2 } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  ConnectorToolView,
  ConnectorView,
  RefreshResult,
} from "@lictory/core/connectors/connectors";
import { relativeTime } from "@lictory/core/lib/work-items";
import { agentUsesConnectors } from "@lictory/core/connectors/rules";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { Dialog } from "@lictory/ui/dialog";
import { Input } from "@lictory/ui/input";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { StatusChip } from "@lictory/ui/status-chip";
import { Switch } from "@lictory/ui/switch";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  InlineError,
  ReadOnlyNotice,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { errorText, tr, trc, trServer } from "@lictory/core/i18n/text";

// Organization settings → Connectors (docs/internals/agents-at-work.md#connectors):
// outside systems (remote MCP servers) the organization connects once and
// agents' owners give to their agents that work in Lictory. Administrators
// add them, test them, choose which tools agents may call and which ask a
// person first. The token is write-only: it is sent once and never shown.

type AuthKind = ConnectorView["auth"]["kind"];
type Tested = { result: RefreshResult; connector: ConnectorView };

const message = (e: unknown) =>
  errorText(e, tr("The request failed. Try again."));

export function OrganizationConnectors() {
  const { organization, isAdmin } = useWorkspace();
  const [connectors, setConnectors] = useState<ConnectorView[]>();
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  // The last test's outcome per connector, said beside it.
  const [problems, setProblems] = useState<Record<string, string>>({});

  const load = useCallback(
    () =>
      callCapability<{ connectors: ConnectorView[] }>("listConnectors", {
        organizationId: organization.id,
      }).then(
        (r) => setConnectors(r.connectors),
        (e: unknown) => setError(message(e)),
      ),
    [organization.id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const replace = (next: ConnectorView) =>
    setConnectors((list) =>
      list?.some((c) => c.id === next.id)
        ? list.map((c) => (c.id === next.id ? next : c))
        : [...(list ?? []), next].sort((a, b) => a.name.localeCompare(b.name)),
    );
  const tested = ({ result, connector }: Tested) => {
    replace(connector);
    setProblems((p) => {
      const next = { ...p };
      if (result.ok) delete next[connector.id];
      else next[connector.id] = trServer(result.error);
      return next;
    });
  };

  return (
    <>
      <SettingsSection
        id="connectors"
        icon={<Plug />}
        title={tr("Connectors")}
        description={tr(
          "Agents that work in Lictory use the organization’s token for these calls.",
        )}
        learnMore="connectors"
        action={
          isAdmin &&
          !adding && (
            <Button size="sm" onClick={() => setAdding(true)}>
              {tr("Add connector")}
            </Button>
          )
        }
      >
        {adding && (
          <ConnectorForm
            onCancel={() => setAdding(false)}
            onSaved={(result) => {
              tested(result);
              setAdding(false);
              setOpen(result.connector.id);
            }}
          />
        )}
        {error && (
          <div className="px-5 py-3">
            <InlineError>{error}</InlineError>
          </div>
        )}
        {connectors && (
          <SettingsList
            isEmpty={!connectors.length}
            empty={tr("No connectors yet.")}
          >
            {connectors.map((connector) => (
              <ConnectorRow
                key={connector.id}
                connector={connector}
                problem={problems[connector.id]}
                open={open === connector.id}
                onToggle={() =>
                  setOpen((o) => (o === connector.id ? null : connector.id))
                }
                onChange={replace}
                onTested={tested}
                onRemoved={() =>
                  setConnectors((list) =>
                    list?.filter((c) => c.id !== connector.id),
                  )
                }
              />
            ))}
          </SettingsList>
        )}
      </SettingsSection>
      {!isAdmin && (
        <ReadOnlyNotice>
          {tr("Only administrators can add connectors and choose their tools.")}
        </ReadOnlyNotice>
      )}
    </>
  );
}

function connectorState(connector: ConnectorView, problem?: string) {
  const enabled = connector.tools.filter((t) => t.enabled).length;
  if (!connector.enabled) return <StatusChip>{tr("Paused")}</StatusChip>;
  if (problem ?? connector.lastError)
    return <StatusChip tone="danger">{tr("Check failed")}</StatusChip>;
  if (!connector.lastSuccessAt)
    return <StatusChip>{tr("Not checked")}</StatusChip>;
  return (
    <StatusChip tone={enabled ? "success" : "neutral"}>
      {tr("{enabled} of {count} tools", {
        enabled,
        count: connector.tools.filter((t) => !t.removed).length,
      })}
    </StatusChip>
  );
}

function ConnectorRow({
  connector,
  problem,
  open,
  onToggle,
  onChange,
  onTested,
  onRemoved,
}: {
  connector: ConnectorView;
  problem?: string;
  open: boolean;
  onToggle: () => void;
  onChange: (next: ConnectorView) => void;
  onTested: (result: Tested) => void;
  onRemoved: () => void;
}) {
  const { organization, isAdmin } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const detailsId = useId();
  const ids = { organizationId: organization.id, connectorId: connector.id };

  async function run(label: string, action: () => Promise<void>) {
    setPending(label);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(null);
    }
  }
  const test = () =>
    run("test", async () =>
      onTested(await callCapability<Tested>("testConnector", ids)),
    );
  const pause = () =>
    run("pause", async () =>
      onChange(
        (
          await callCapability<{ connector: ConnectorView }>(
            "updateConnector",
            { ...ids, enabled: !connector.enabled },
          )
        ).connector,
      ),
    );
  const remove = () =>
    run("remove", async () => {
      await callCapability("deleteConnector", ids);
      setRemoving(false);
      onRemoved();
    });
  // A removal in flight finishes before the dialog may close; closing it
  // forgets the refusal it showed.
  const closeRemove = () => {
    if (pending === "remove") return;
    setRemoving(false);
    setError(undefined);
  };
  const failure =
    problem ?? (connector.lastError && trServer(connector.lastError));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
        <div className="min-w-0 flex-1 basis-48">
          <p className="truncate text-[13px] font-medium">{connector.name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {connector.host}
          </p>
        </div>
        {connectorState(connector, problem)}
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={onToggle}
        >
          {open ? tr("Close") : isAdmin ? tr("Manage") : tr("Tools")}
          <span className="sr-only"> {connector.name}</span>
        </Button>
      </div>
      {open && (
        <div id={detailsId} className="space-y-3 px-5 pb-4">
          <p className="text-xs text-muted-foreground">
            {connector.server
              ? `${connector.server.name ?? tr("MCP server")}${connector.server.version ? ` ${connector.server.version}` : ""} · `
              : ""}
            {connector.lastCheckedAt
              ? tr("Checked {time}", {
                  time: relativeTime(connector.lastCheckedAt),
                })
              : tr("Not checked yet")}
            {" · "}
            {tr(
              { one: "{count} agent", other: "{count} agents" },
              { count: connector.agentCount },
            )}
          </p>
          {failure && (
            <p role="status" className="text-xs text-destructive">
              {failure}
            </p>
          )}
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={pending !== null}
                onClick={() => void test()}
              >
                <RefreshCw className="size-3.5" aria-hidden />
                {pending === "test" ? tr("Testing…") : tr("Test connection")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending !== null}
                onClick={() => setEditing((e) => !e)}
              >
                {tr("Edit")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending !== null}
                onClick={() => void pause()}
              >
                {connector.enabled ? (
                  <Pause className="size-3.5" aria-hidden />
                ) : (
                  <Play className="size-3.5" aria-hidden />
                )}
                {connector.enabled ? tr("Pause") : tr("Resume")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending !== null}
                onClick={() => {
                  setError(undefined);
                  setRemoving(true);
                }}
              >
                <Trash2 className="size-3.5" aria-hidden />
                {tr("Remove")}
              </Button>
            </div>
          )}
          {!removing && <InlineError>{error}</InlineError>}
          {removing && (
            <Dialog
              title={tr("Remove {name}?", { name: connector.name })}
              description={tr("Its token is deleted and every agent loses it.")}
              onClose={closeRemove}
              onSubmit={() => {
                if (pending === null) void remove();
              }}
              footer={
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={pending === "remove"}
                    onClick={closeRemove}
                  >
                    {tr("Cancel")}
                  </Button>
                  <Button
                    type="submit"
                    variant="danger"
                    disabled={pending !== null}
                  >
                    {pending === "remove" ? tr("Removing…") : tr("Remove")}
                  </Button>
                </>
              }
            >
              <InlineError>{error}</InlineError>
            </Dialog>
          )}
          {editing && (
            <ConnectorForm
              connector={connector}
              onCancel={() => setEditing(false)}
              onSaved={({ connector: next }) => {
                onChange(next);
                setEditing(false);
              }}
            />
          )}
          <ToolList connector={connector} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

function ToolList({
  connector,
  onChange,
}: {
  connector: ConnectorView;
  onChange: (next: ConnectorView) => void;
}) {
  const { organization, isAdmin } = useWorkspace();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  async function set(
    tool: ConnectorToolView,
    change: { enabled?: boolean; asksFirst?: boolean },
  ) {
    setBusy(tool.name);
    setError(undefined);
    try {
      onChange(
        (
          await callCapability<{ connector: ConnectorView }>(
            "setConnectorTool",
            {
              organizationId: organization.id,
              connectorId: connector.id,
              tool: tool.name,
              ...change,
            },
          )
        ).connector,
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }
  if (!connector.tools.length)
    return (
      <p className="text-[13px] text-muted-foreground">
        {tr("No tools listed yet. Test the connection to list them.")}
      </p>
    );
  return (
    <div>
      <InlineError>{error}</InlineError>
      <ul
        aria-label={tr("{connector} tools", { connector: connector.name })}
        className="divide-y divide-border rounded-lg border"
      >
        {connector.tools.map((tool) => (
          <li
            key={tool.name}
            className="flex flex-wrap items-start gap-x-4 gap-y-2 px-3 py-2.5"
          >
            <div className="min-w-0 flex-1 basis-56">
              <p className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-xs font-medium break-all">
                  {tool.name}
                </span>
                {tool.readOnlyHint && (
                  <StatusChip>{tr("Says read-only")}</StatusChip>
                )}
                {tool.destructiveHint && (
                  <StatusChip tone="attention">
                    {tr("Says destructive")}
                  </StatusChip>
                )}
                {tool.removed ? (
                  <StatusChip>{tr("No longer offered")}</StatusChip>
                ) : tool.disabledReason === "changed" ? (
                  <StatusChip tone="attention">
                    {tr("Changed since enabled")}
                  </StatusChip>
                ) : null}
              </p>
              {tool.description && (
                <p className="mt-0.5 line-clamp-3 text-xs leading-5 text-muted-foreground">
                  {tool.description}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-4 text-xs">
              <label className="flex items-center gap-1.5">
                <Checkbox
                  checked={tool.asksFirst}
                  disabled={!isAdmin || busy !== null}
                  onCheckedChange={(checked) =>
                    void set(tool, { asksFirst: checked === true })
                  }
                  aria-label={tr("{tool} asks a person first", {
                    tool: tool.name,
                  })}
                />
                {tr("Ask first")}
              </label>
              <Switch
                size="sm"
                checked={tool.enabled}
                disabled={!isAdmin || busy !== null || tool.removed}
                onCheckedChange={(checked) =>
                  void set(tool, { enabled: checked })
                }
                aria-label={tr("Enable {tool}", { tool: tool.name })}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Adding a connector, or changing one. The token field is empty when
// editing: leaving it empty keeps the stored token.
function ConnectorForm({
  connector,
  onSaved,
  onCancel,
}: {
  connector?: ConnectorView;
  onSaved: (result: Tested) => void;
  onCancel: () => void;
}) {
  const { organization, directory } = useWorkspace();
  const { agents } = useFactory();
  const [name, setName] = useState(connector?.name ?? "");
  const [url, setUrl] = useState(connector?.url ?? "");
  const [kind, setKind] = useState<AuthKind>(connector?.auth.kind ?? "bearer");
  const [header, setHeader] = useState(connector?.auth.header ?? "X-API-Key");
  const [secret, setSecret] = useState("");
  const [agentIds, setAgentIds] = useState<string[] | null>(
    connector?.agentIds ?? null,
  );
  const [projectIds, setProjectIds] = useState<string[] | null>(
    connector?.projectIds ?? null,
  );
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const errorId = useId();
  const authLabel = useId();
  const hosted = agents.filter(
    (a) => agentUsesConnectors(a.kind) && !a.archivedAt,
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    const token = secret.trim() || undefined;
    const auth =
      kind === "none"
        ? { kind }
        : kind === "bearer"
          ? { kind, secret: token }
          : { kind, header, secret: token };
    try {
      if (connector) {
        const authChanged =
          kind !== connector.auth.kind ||
          token !== undefined ||
          (kind === "header" && header !== connector.auth.header);
        const { connector: next } = await callCapability<{
          connector: ConnectorView;
        }>("updateConnector", {
          organizationId: organization.id,
          connectorId: connector.id,
          name,
          url,
          ...(authChanged && { auth }),
          agentIds,
          projectIds,
        });
        onSaved({
          result: {
            ok: true,
            tools: next.tools.length,
            added: [],
            removed: [],
          },
          connector: next,
        });
      } else
        onSaved(
          await callCapability<Tested>("createConnector", {
            organizationId: organization.id,
            name,
            url,
            auth,
            agentIds,
            projectIds,
          }),
        );
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  }

  const field = "mt-1.5 h-8 rounded-md text-[13px]";
  return (
    <form
      onSubmit={submit}
      aria-label={
        connector
          ? tr("Edit {name}", { name: connector.name })
          : tr("New connector")
      }
      className="space-y-3 border-b border-border px-5 py-4 text-[13px]"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block font-medium">
          {tr("Name")}
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("e.g. Product analytics")}
            maxLength={60}
            required
            className={field}
          />
        </label>
        <label className="block font-medium">
          {tr("MCP server URL")}
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://mcp.example.com/mcp"
            required={!connector}
            aria-describedby={error ? errorId : undefined}
            className={`${field} font-mono text-xs`}
          />
        </label>
      </div>
      <div className="space-y-2">
        <p id={authLabel} className="font-medium">
          {tr("Authentication")}
        </p>
        <Segmented<AuthKind>
          value={kind}
          onValueChange={setKind}
          aria-labelledby={authLabel}
        >
          <SegmentedItem value="bearer">{tr("Bearer token")}</SegmentedItem>
          <SegmentedItem value="header">{tr("Header")}</SegmentedItem>
          <SegmentedItem value="none">{trc("feminine", "None")}</SegmentedItem>
        </Segmented>
        {kind !== "none" && (
          <div className="grid gap-3 sm:grid-cols-2">
            {kind === "header" && (
              <label className="block font-medium">
                {tr("Header name")}
                <Input
                  value={header}
                  onChange={(e) => setHeader(e.target.value)}
                  className={`${field} font-mono text-xs`}
                />
              </label>
            )}
            <label className="block font-medium">
              {tr("Token")}
              <Input
                type="password"
                autoComplete="off"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={
                  connector?.auth.hasSecret
                    ? tr("Leave empty to keep the current token")
                    : tr("Paste the token")
                }
                className={`${field} font-mono text-xs`}
              />
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {tr("Stored encrypted and never shown again")}
              </span>
            </label>
          </div>
        )}
      </div>
      <Limit
        label={tr("Limit to agents")}
        hint={tr("Only these agents can be given it")}
        options={hosted.map((a) => ({ id: a.id, label: a.name }))}
        value={agentIds}
        onChange={setAgentIds}
      />
      <Limit
        label={tr("Limit to projects")}
        hint={tr("Only agents whose scope lies inside these projects")}
        options={directory.projects.map((p) => ({
          id: p.id,
          label: `${p.key} · ${p.name}`,
        }))}
        value={projectIds}
        onChange={setProjectIds}
      />
      <InlineError id={errorId}>{error}</InlineError>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending
            ? connector
              ? tr("Saving…")
              : tr("Connecting…")
            : connector
              ? tr("Save")
              : tr("Add and test")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

// An optional allowlist: off means everyone; on lists checkboxes.
function Limit({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  options: { id: string; label: string }[];
  value: string[] | null;
  onChange: (next: string[] | null) => void;
}) {
  if (!options.length && value === null) return null;
  return (
    <fieldset className="space-y-1.5">
      <legend className="sr-only">{label}</legend>
      <label className="flex items-center gap-2 font-medium">
        <Switch
          size="sm"
          checked={value !== null}
          onCheckedChange={(on) => onChange(on === true ? [] : null)}
        />
        {label}
      </label>
      {value !== null && (
        <>
          <p className="text-xs text-muted-foreground">{hint}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {options.map((option) => (
              <label key={option.id} className="flex items-center gap-1.5">
                <Checkbox
                  checked={value.includes(option.id)}
                  onCheckedChange={(checked) =>
                    onChange(
                      checked === true
                        ? [...value, option.id]
                        : value.filter((id) => id !== option.id),
                    )
                  }
                />
                {option.label}
              </label>
            ))}
          </div>
        </>
      )}
    </fieldset>
  );
}
