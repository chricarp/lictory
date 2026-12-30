import {
  ArrowRight,
  BellRing,
  CircleAlert,
  CircleCheck,
  CirclePause,
  Clock,
  RotateCcw,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useMemberships } from "@lictory/platform/data/memberships";
import type { SubscriptionView } from "@lictory/core/agent-events/subscriptions";
import {
  agentEventTypeList,
  agentEventTypes,
  partOfNotice,
  type AgentEventType,
} from "@lictory/core/agent-events/catalog";
import { callCapability } from "@lictory/core/capabilities/client";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input } from "@lictory/ui/input";
import { StatusChip, type StatusTone } from "@lictory/ui/status-chip";
import { Switch } from "@lictory/ui/switch";
import { Link } from "@lictory/platform/lib/navigation";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import {
  InlineError,
  SettingsBody,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { msg, tr, trServer, type Message } from "@lictory/core/i18n/text";

// Event webhooks wake an agent that cannot hold a connection open when
// something waits on its person: a URL and a bearer secret (Grok, Claude
// routines, OpenClaw hooks), or an MCP Events subscription an MCP client
// created itself. A webhook bound to a Factory agent lives on that agent's
// page (Wake-ups); Account settings keeps the person's own, for tools using a
// personal access token. Creating one stays in the browser: it holds a
// credential. The parts below serve both places.

type Organization = ReturnType<typeof useMemberships>["organizations"][number];

function offeredEvents(
  organizations: readonly Organization[],
  id?: string | null,
) {
  return agentEventTypeList.filter((type) =>
    agentEventTypes[type].from.some((kind) => {
      const part = partOfNotice(kind);
      return (
        !part ||
        organizations.some((o) => (!id || o.id === id) && o.parts[part])
      );
    }),
  );
}
type TestOutcome =
  | { ok: true; status: number }
  | { ok: false; status: number | null; reason: string; detail: string };
type Action = "test" | "pause" | "resume" | "remove";

const ALL = "all";

const statusTone: Record<SubscriptionView["status"], StatusTone> = {
  active: "success",
  paused: "neutral",
  suspended: "danger",
  expired: "attention",
};

const statusIcon: Record<SubscriptionView["status"], ReactNode> = {
  active: <CircleCheck />,
  paused: <CirclePause />,
  suspended: <CircleAlert />,
  expired: <Clock />,
};

const statusLabel: Record<SubscriptionView["status"], Message> = {
  active: msg("Active"),
  paused: msg("Paused"),
  suspended: msg("Suspended"),
  expired: msg("Expired"),
};

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// The person's webhooks and MCP event subscriptions, and what they can do
// with them. Everything is the person's own: the server lists and changes
// only subscriptions they created (or their agents' clients did).
export function useEventSubscriptions() {
  const [subscriptions, setSubscriptions] = useState<SubscriptionView[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ id: string; text: string } | null>(
    null,
  );
  const [pending, setPending] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await callCapability<{
        subscriptions: SubscriptionView[];
      }>("listEventSubscriptions");
      setSubscriptions(result.subscriptions);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    callCapability<{ subscriptions: SubscriptionView[] }>(
      "listEventSubscriptions",
    ).then(
      (result) => setSubscriptions(result.subscriptions),
      (e: Error) => setError(e.message),
    );
  }, []);

  // Adds a webhook; true when it was added.
  const create = async (input: {
    name: string;
    url: string;
    secret: string;
    organizationId: string | null;
    agentId?: string | null;
    eventTypes: AgentEventType[];
  }) => {
    setPending("create");
    setError(null);
    try {
      await callCapability("createEventWebhook", input);
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setPending(null);
    }
  };

  const act = async (subscription: SubscriptionView, action: Action) => {
    setPending(`${action}:${subscription.id}`);
    setError(null);
    setNotice(null);
    try {
      if (action === "test") {
        const outcome = await callCapability<TestOutcome>("testEventWebhook", {
          subscriptionId: subscription.id,
        });
        setNotice({
          id: subscription.id,
          text: outcome.ok
            ? tr("The receiver accepted the test event ({status}).", {
                status: outcome.status,
              })
            : tr("The test event was not accepted: {detail}", {
                detail: trServer(outcome.detail),
              }),
        });
      } else if (action === "remove")
        await callCapability("deleteEventSubscription", {
          subscriptionId: subscription.id,
        });
      else
        await callCapability("setEventSubscriptionState", {
          subscriptionId: subscription.id,
          step: action,
        });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  };

  return {
    subscriptions,
    error,
    setError,
    notice,
    pending,
    create,
    act,
  };
}

// The form for a new webhook. With `organizations` the person chooses where
// events come from; an agent's webhook takes its agent's organization.
export function WebhookForm({
  organizations,
  agentOrganization,
  placeholder = tr("Daily updates"),
  pending,
  onSubmit,
  onCancel,
  onInvalid,
}: {
  organizations?: readonly Organization[];
  agentOrganization?: Organization;
  placeholder?: string;
  pending: boolean;
  onSubmit: (input: {
    name: string;
    url: string;
    secret: string;
    organizationId: string | null;
    eventTypes: AgentEventType[];
  }) => Promise<boolean>;
  onCancel: () => void;
  onInvalid: (message: string) => void;
}) {
  const organizationLabel = useId();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [organizationId, setOrganizationId] = useState(ALL);
  const [allTypes, setAllTypes] = useState(true);
  const [types, setTypes] = useState<AgentEventType[]>([]);

  const offered = offeredEvents(
    organizations ?? (agentOrganization ? [agentOrganization] : []),
    organizationId === ALL ? null : organizationId,
  );
  const selected = types.filter((type) => offered.includes(type));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!allTypes && !selected.length) {
      onInvalid(tr("Choose at least one event type, or send every type."));
      return;
    }
    const added = await onSubmit({
      name,
      url,
      secret,
      organizationId: organizationId === ALL ? null : organizationId,
      eventTypes: allTypes ? [] : selected,
    });
    if (added) {
      setName("");
      setUrl("");
      setSecret("");
      setTypes([]);
      setAllTypes(true);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="space-y-3"
      aria-label={tr("New webhook")}
    >
      <div className={organizations ? "grid gap-3 sm:grid-cols-2" : undefined}>
        <label className="block text-[13px] font-medium">
          {tr("Name")}
          <Input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={placeholder}
            className="mt-1.5 h-8 rounded-md text-sm"
          />
        </label>
        {organizations && (
          <div className="text-[13px] font-medium">
            <span id={organizationLabel}>{tr("Events from")}</span>
            <DropdownSelect
              aria-labelledby={organizationLabel}
              className="mt-1.5 w-full"
              value={organizationId}
              onValueChange={setOrganizationId}
            >
              <DropdownSelectOption value={ALL}>
                {tr("All your organizations")}
              </DropdownSelectOption>
              {organizations.map((o) => (
                <DropdownSelectOption key={o.id} value={o.id}>
                  {o.name}
                </DropdownSelectOption>
              ))}
            </DropdownSelect>
          </div>
        )}
      </div>
      <label className="block text-[13px] font-medium">
        {tr("URL")}
        <Input
          required
          type="url"
          inputMode="url"
          maxLength={2048}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={tr("e.g. https://hooks.example.com/agent")}
          className="mt-1.5 h-8 rounded-md font-mono text-xs"
        />
      </label>
      <label className="block text-[13px] font-medium">
        {tr("Bearer secret")}
        <Input
          required
          type="password"
          autoComplete="off"
          maxLength={4096}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder={tr("Sent as Authorization: Bearer …")}
          className="mt-1.5 h-8 rounded-md font-mono text-xs"
        />
      </label>
      <div className="space-y-2">
        <label className="flex items-center gap-2 text-[13px] font-medium">
          <Switch checked={allTypes} onCheckedChange={setAllTypes} />
          {tr("Every event type")}
        </label>
        {!allTypes && (
          <fieldset className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
            <legend className="sr-only">{tr("Event types")}</legend>
            {offered.map((type) => (
              <label
                key={type}
                className="flex items-center gap-2 text-[13px]"
                title={tr(agentEventTypes[type].description)}
              >
                <Checkbox
                  checked={types.includes(type)}
                  onCheckedChange={(checked) =>
                    setTypes((current) =>
                      checked
                        ? [...current, type]
                        : current.filter((t) => t !== type),
                    )
                  }
                />
                {tr(agentEventTypes[type].label)}
              </label>
            ))}
          </fieldset>
        )}
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? tr("Adding…") : tr("Add webhook")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

// One webhook or MCP subscription: its state, where it sends, what it
// delivered, the last problem and its actions. `where` names the
// organization it covers (Account settings); an agent's page omits it.
export function SubscriptionDetails({
  subscription,
  where,
  busy,
  notice,
  onAct,
}: {
  subscription: SubscriptionView;
  where?: string;
  busy: boolean;
  notice: string | null;
  onAct: (action: Action) => void;
}) {
  const offered = offeredEvents(
    useMemberships().organizations,
    subscription.organizationId,
  );
  const typesText = subscription.eventTypes.length
    ? subscription.eventTypes
        .filter((type) => offered.includes(type))
        .map((type) => tr(agentEventTypes[type].label))
        .join(", ") || tr("No active event types")
    : tr("Every event type");
  return (
    <div data-testid="event-webhook" className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="truncate font-medium">{subscription.name}</span>
          {/* Active but failing: the receiver refused the last attempts and
              Lictory tries again. Not a green "Active" above a red problem
              line: the chip says what the line below explains. */}
          {subscription.status === "active" && subscription.retry ? (
            <StatusChip tone="attention" icon={<RotateCcw />}>
              {tr("Retrying")}
            </StatusChip>
          ) : (
            <StatusChip
              tone={statusTone[subscription.status]}
              icon={statusIcon[subscription.status]}
            >
              {tr(statusLabel[subscription.status])}
            </StatusChip>
          )}
          <span className="shrink-0 text-xs text-muted-foreground">
            {subscription.kind === "mcp" ? tr("MCP Events") : tr("Webhook")}
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {subscription.kind === "webhook" && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => onAct("test")}
              aria-label={tr("Send a test event to {name}", {
                name: subscription.name,
              })}
            >
              {tr("Test")}
            </Button>
          )}
          {/* A suspended one is already stopped: its next step is Resume,
              once the receiver works again. */}
          {subscription.steps.includes("pause") &&
            subscription.status !== "suspended" && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => onAct("pause")}
                aria-label={tr("Pause {name}", {
                  name: subscription.name,
                })}
              >
                {tr("Pause")}
              </Button>
            )}
          {subscription.steps.includes("resume") && (
            <Button
              size="sm"
              variant={
                subscription.status === "suspended" ? "secondary" : "ghost"
              }
              disabled={busy}
              onClick={() => onAct("resume")}
              aria-label={tr("Resume {name}", {
                name: subscription.name,
              })}
            >
              {tr("Resume")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => onAct("remove")}
            aria-label={tr("Remove {name}", {
              name: subscription.name,
            })}
          >
            {tr("Remove")}
          </Button>
        </div>
      </div>
      <p className="text-xs break-words text-muted-foreground">
        <code className="font-mono break-all">{hostOf(subscription.url)}</code>
        {where ? ` · ${where}` : ""} · {typesText}
      </p>
      <p
        className="text-xs text-muted-foreground tabular-nums"
        data-testid="event-webhook-state"
      >
        {/* Events delivered, and when the receiver last accepted anything
            (a test event counts there, not as delivered). Past times read as
            everywhere else ("5m ago"); times to come (the next try, the
            renewal) stay dates. */}
        {[
          subscription.deliveredCount === 0
            ? tr("No events delivered yet")
            : tr(
                {
                  one: "{count} event delivered",
                  other: "{count} events delivered",
                },
                { count: subscription.deliveredCount },
              ),
          ...(subscription.lastSuccessAt
            ? [
                tr("receiver last accepted {time}", {
                  time: relativeTime(subscription.lastSuccessAt),
                }),
              ]
            : []),
          ...(subscription.pending
            ? [
                tr("{count} waiting", {
                  count:
                    subscription.pending > 100 ? "100+" : subscription.pending,
                }),
              ]
            : []),
          ...(subscription.kind === "mcp" && subscription.refreshBefore
            ? [
                tr("renew before {time}", {
                  time: absoluteTime(subscription.refreshBefore),
                }),
              ]
            : []),
        ].join(" · ")}
      </p>
      {/* Why the chip is not green: the sentence the person acts on. */}
      {subscription.statusReason && subscription.status !== "active" && (
        <p className="text-xs font-medium text-foreground">
          {trServer(subscription.statusReason)}
        </p>
      )}
      {subscription.lastErrorDetail &&
        !(
          subscription.status !== "active" &&
          subscription.statusReason?.includes(subscription.lastErrorDetail)
        ) && (
          <p className="text-xs text-destructive" role="status">
            {subscription.lastAttemptAt
              ? tr("Last problem ({time}): {detail}", {
                  time: relativeTime(subscription.lastAttemptAt),
                  detail: trServer(subscription.lastErrorDetail),
                })
              : tr("Last problem: {detail}", {
                  detail: trServer(subscription.lastErrorDetail),
                })}
            {subscription.retry &&
              ` ${tr(
                {
                  one: "{count} failed attempt; trying again {time}.",
                  other: "{count} failed attempts; trying again {time}.",
                },
                {
                  count: subscription.retry.failedAttempts,
                  time: absoluteTime(subscription.retry.nextAttemptAt),
                },
              )}`}
          </p>
        )}
      {notice && (
        <p
          role="status"
          data-testid="event-webhook-test"
          className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-foreground"
        >
          {notice}
        </p>
      )}
    </div>
  );
}

// Account settings → Event webhooks: the person's own webhooks, which wake a
// script or tool using a personal access token, and the MCP Events
// subscriptions such tools created. A Factory agent's webhooks and
// subscriptions are on the agent's page; they are only pointed to here, so
// nothing is listed twice.
export function EventWebhooksSection() {
  const { subscriptions, error, setError, notice, pending, create, act } =
    useEventSubscriptions();
  const { organizations } = useMemberships();
  const [creating, setCreating] = useState(false);
  const organizationName = (id: string | null) =>
    id
      ? (organizations.find((o) => o.id === id)?.name ?? tr("One organization"))
      : tr("All your organizations");
  const own = subscriptions?.filter((s) => !s.agentId) ?? null;
  // Agents with wake-ups, each once, linking to its page.
  const agents = [
    ...new Map(
      (subscriptions ?? [])
        .filter(
          (s) =>
            s.agentId &&
            organizations.some(
              (o) =>
                o.id === (s.agent?.organizationId ?? s.organizationId) &&
                o.parts.factory,
            ),
        )
        .map((s) => [
          s.agentId!,
          {
            id: s.agentId!,
            name: s.agent?.name ?? tr("An agent"),
            organization: organizations.find(
              (o) => o.id === (s.agent?.organizationId ?? s.organizationId),
            ),
            count: subscriptions!.filter((t) => t.agentId === s.agentId).length,
          },
        ]),
    ).values(),
  ];

  return (
    <SettingsSection
      id="webhooks"
      icon={<BellRing />}
      title={tr("Event webhooks")}
      description={tr(
        "Wakes a tool that uses your access token when something waits on you.",
      )}
      action={
        !creating ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setCreating(true);
              setError(null);
            }}
          >
            {tr("New webhook")}
          </Button>
        ) : undefined
      }
      footer={tr(
        "Posts identifiers and a short title, never the content. Stops after five failed deliveries until resumed.",
      )}
    >
      {creating && (
        <SettingsBody>
          <WebhookForm
            organizations={organizations}
            pending={pending === "create"}
            onSubmit={async (input) => {
              const added = await create(input);
              if (added) setCreating(false);
              return added;
            }}
            onCancel={() => setCreating(false)}
            onInvalid={setError}
          />
        </SettingsBody>
      )}
      {error && (
        <SettingsBody>
          <InlineError>{error}</InlineError>
        </SettingsBody>
      )}
      <SettingsList
        isEmpty={own !== null && own.length === 0}
        empty={tr("No webhooks yet.")}
      >
        {own?.map((subscription) => (
          <div key={subscription.id} className="px-5 py-3">
            <SubscriptionDetails
              subscription={subscription}
              where={organizationName(subscription.organizationId)}
              busy={pending?.endsWith(`:${subscription.id}`) ?? false}
              notice={notice?.id === subscription.id ? notice.text : null}
              onAct={(action) => void act(subscription, action)}
            />
          </div>
        ))}
      </SettingsList>
      {agents.length > 0 && (
        <SettingsBody className="space-y-1.5 border-t border-border">
          <p className="text-xs text-muted-foreground">
            {tr("Your agents' wake-ups are on their pages:")}
          </p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {agents.map((agent) => (
              <li key={agent.id}>
                {agent.organization ? (
                  <Link
                    href={factoryPaths.agent(
                      agent.organization.slug,
                      agent.id,
                      "wake-ups",
                    )}
                    className="inline-flex items-center gap-1 rounded-sm text-[13px] font-medium focus-ring outline-none hover:underline"
                  >
                    {agent.name}
                    <span className="font-normal text-muted-foreground">
                      {tr(
                        { one: "{count} wake-up", other: "{count} wake-ups" },
                        { count: agent.count },
                      )}
                    </span>
                    <ArrowRight aria-hidden className="size-3" />
                  </Link>
                ) : (
                  <span className="text-[13px]">{agent.name}</span>
                )}
              </li>
            ))}
          </ul>
        </SettingsBody>
      )}
    </SettingsSection>
  );
}
