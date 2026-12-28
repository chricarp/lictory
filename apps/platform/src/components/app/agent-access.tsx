import { formatDate } from "@lictory/core/lib/work-items";
import { Copy, KeyRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AccessTokenSummary } from "@lictory/core/capabilities/access-tokens";
import { callCapability } from "@lictory/core/capabilities/client";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input } from "@lictory/ui/input";
import { Badge } from "@lictory/ui/primitives";
import { Link } from "@lictory/platform/lib/navigation";
import { useMemberships } from "@lictory/platform/data/memberships";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  InlineError,
  SettingsBody,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { msg, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

const expiries = [
  { value: "30", label: msg("30 days") },
  { value: "90", label: msg("90 days") },
  { value: "365", label: msg("1 year") },
  { value: "7", label: msg("7 days") },
  { value: "never", label: msg("No expiry") },
];

const date = formatDate;

function stateOf(token: AccessTokenSummary) {
  if (token.revokedAt) return tr("Revoked");
  if (token.expiresAt && new Date(token.expiresAt) <= new Date())
    return tr("Expired");
  return null;
}

// Where an agent is connected: each organization's Agents page. An
// agent has its own name, scope, token and wake-ups there.
function ConnectAgentLinks() {
  const organizations = useMemberships().organizations.filter(
    (o) => o.parts.factory,
  );
  if (!organizations.length) return null;
  const link =
    "inline-flex items-center gap-1 rounded-sm font-medium text-foreground focus-ring outline-none hover:underline";
  return (
    <p className="text-xs text-muted-foreground">
      {tr(
        "Connecting an AI agent? With a token it acts as you, decisions included. Give it an agent instead:",
      )}{" "}
      {organizations.length === 1 ? (
        <Link
          href={factoryPaths.agents(organizations[0]!.slug)}
          className={link}
        >
          {tr("Add an agent")}
        </Link>
      ) : (
        organizations.map((o, i) => (
          <span key={o.id}>
            {i > 0 && " · "}
            <Link href={factoryPaths.agents(o.slug)} className={link}>
              {tr("{name} › Agents", { name: o.name })}
            </Link>
          </span>
        ))
      )}
    </p>
  );
}

// Personal access tokens let a script or tool (any MCP client) work in
// Lictory as you, with exactly your permissions in every organization. An
// AI agent with its own name and scope is an agent of the organization instead; its
// tokens are on its page, never here.
export function AgentAccessSection() {
  const [tokens, setTokens] = useState<AccessTokenSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState(false);
  const [name, setName] = useState("");
  const [access, setAccess] = useState<"read" | "write">("write");
  const [expiry, setExpiry] = useState("90");
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const endpoint =
    typeof window === "undefined"
      ? "/api/mcp"
      : `${window.location.origin}/api/mcp`;

  const load = useCallback(async () => {
    try {
      const result = await callCapability<{ tokens: AccessTokenSummary[] }>(
        "listAccessTokens",
      );
      setTokens(result.tokens);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    callCapability<{ tokens: AccessTokenSummary[] }>("listAccessTokens").then(
      (result) => setTokens(result.tokens),
      (e: Error) => setError(e.message),
    );
  }, []);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await callCapability<{ secret: string }>(
        "createAccessToken",
        {
          name,
          access,
          expiresInDays: expiry === "never" ? null : Number(expiry),
        },
      );
      setSecret(result.secret);
      setCopied(false);
      setCreating(false);
      setName("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  async function revoke(token: AccessTokenSummary) {
    setError(null);
    try {
      await callCapability("revokeAccessToken", { tokenId: token.id });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const active = tokens?.filter((t) => !stateOf(t)) ?? [];
  const inactive = tokens?.filter((t) => stateOf(t)) ?? [];

  return (
    <SettingsSection
      id="tokens"
      icon={<KeyRound />}
      title={tr("Personal access tokens")}
      description={
        <>
          {rich(
            "For scripts and tools that act as you over MCP, with your permissions. Endpoint: {endpoint}",
            {
              endpoint: (
                <code className="rounded bg-muted px-1 py-0.5 text-xs">
                  {endpoint}
                </code>
              ),
            },
          )}
        </>
      }
      action={
        !creating ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setCreating(true);
              setSecret(null);
            }}
          >
            {tr("New token")}
          </Button>
        ) : undefined
      }
      footer={
        <div className="space-y-1.5">
          <p>
            {tr(
              "Tokens can’t create tokens, connect integrations or change your account.",
            )}
          </p>
          <ConnectAgentLinks />
        </div>
      }
    >
      {secret && (
        <SettingsBody className="space-y-2 bg-muted/40">
          <p className="text-[13px] font-medium">
            {tr("Copy this token now. It will not be shown again.")}
          </p>
          <div className="flex items-center gap-2">
            <code
              data-testid="access-token-secret"
              className="min-w-0 flex-1 truncate rounded-md bg-background px-2 py-1.5 font-mono text-xs shadow-(--shadow-border)"
            >
              {secret}
            </code>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(secret);
                setCopied(true);
              }}
            >
              <Copy className="size-3.5" />
              {copied ? tr("Copied") : tr("Copy")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {rich(
              "Configure your tool to send it as {code} to the endpoint above.",
              { code: <code>Authorization: Bearer &lt;token&gt;</code> },
            )}
          </p>
        </SettingsBody>
      )}
      {creating && (
        <SettingsBody>
          <form onSubmit={create} className="flex flex-wrap items-end gap-3">
            <label className="block min-w-48 flex-1 text-[13px] font-medium">
              {tr("Name")}
              <Input
                autoFocus
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr("e.g. Release notes script")}
                className="mt-1.5 h-8 rounded-md text-sm"
              />
            </label>
            <div className="text-[13px] font-medium">
              <span id="token-access-label">{tr("Access")}</span>
              <DropdownSelect
                aria-labelledby="token-access-label"
                className="mt-1.5 w-auto min-w-36"
                value={access}
                onValueChange={(v) => setAccess(v as "read" | "write")}
              >
                <DropdownSelectOption value="write">
                  {tr("Read & write")}
                </DropdownSelectOption>
                <DropdownSelectOption value="read">
                  {tr("Read only")}
                </DropdownSelectOption>
              </DropdownSelect>
            </div>
            <div className="text-[13px] font-medium">
              <span id="token-expiry-label">{tr("Expires")}</span>
              <DropdownSelect
                aria-labelledby="token-expiry-label"
                className="mt-1.5 w-auto min-w-32"
                value={expiry}
                onValueChange={setExpiry}
              >
                {expiries.map((e) => (
                  <DropdownSelectOption key={e.value} value={e.value}>
                    {tr(e.label)}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? tr("Creating…") : tr("Create token")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setCreating(false)}
              >
                {tr("Cancel")}
              </Button>
            </div>
          </form>
        </SettingsBody>
      )}
      {error && (
        <SettingsBody>
          <InlineError>{error}</InlineError>
        </SettingsBody>
      )}
      <SettingsList
        isEmpty={tokens !== null && tokens.length === 0}
        empty={tr("No tokens yet.")}
      >
        {[...active, ...inactive].map((token) => {
          const state = stateOf(token);
          return (
            <div
              key={token.id}
              className="flex items-center justify-between gap-3 px-5 py-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  <span className="truncate">{token.name}</span>
                  <Badge>
                    {token.access === "write"
                      ? tr("Read & write")
                      : tr("Read only")}
                  </Badge>
                  {state && <Badge>{state}</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  <code>{token.prefix}…</code>
                  {[
                    "",
                    tr("Created {time}", { time: date(token.createdAt) }),
                    ...(token.expiresAt && !state
                      ? [tr("Expires {time}", { time: date(token.expiresAt) })]
                      : []),
                    token.lastUsedAt
                      ? tr("Last used {time}", { time: date(token.lastUsedAt) })
                      : tr("Never used"),
                  ].join(" · ")}
                </p>
              </div>
              {!state && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => revoke(token)}
                  aria-label={tr("Revoke {name}", { name: token.name })}
                >
                  {tr("Revoke")}
                </Button>
              )}
            </div>
          );
        })}
      </SettingsList>
    </SettingsSection>
  );
}
