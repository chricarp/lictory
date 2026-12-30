import { useId, useMemo, useState } from "react";
import {
  Archive,
  Check,
  Hash,
  Lock,
  MessageSquarePlus,
  Plus,
  Search,
} from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { normalizeChannelName } from "@lictory/core/channels/shared";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import { EmptyState } from "@lictory/ui/primitives";
import { StatusChip } from "@lictory/ui/status-chip";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { ListRow } from "@lictory/platform/components/shell/list-row";
import { SectionCaption } from "@lictory/platform/components/shell/panel";
import { Actor, Facepile } from "@lictory/platform/components/identity/actor";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { Checkbox } from "@lictory/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@lictory/ui/select";
import { Popover } from "@lictory/ui/popover";
import { toast } from "@lictory/ui/toast";
import {
  Dialog,
  Field,
  RadioCards,
} from "@lictory/platform/components/spaces/dialog";
import { PeoplePicker } from "@lictory/platform/components/ui/people-picker";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  isMembersOnly,
  peopleIn,
} from "@lictory/platform/components/workspace/readers";
import { useRouter } from "@lictory/platform/lib/navigation";
import { useChannels } from "@lictory/platform/components/channels/store";
import {
  channelLabel,
  type Channel,
} from "@lictory/platform/components/channels/data";
import {
  SearchPanel,
  type SearchResult,
} from "@lictory/platform/components/channels/side-panels";
import { tr, trc } from "@lictory/core/i18n/text";

// /{org}/channels: every channel I can read, joined or not, with a filter,
// and the ways to start a conversation (a new channel, a direct message).

export function ChannelBrowser() {
  const { organization, memberName, mutateConfirmed, directory } =
    useWorkspace();
  const router = useRouter();
  const { list, loaded } = useChannels();
  const directId = useId();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [messaging, setMessaging] = useState(false);
  const [searching, setSearching] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const channels = useMemo(() => {
    const q = normalizeChannelName(query);
    return list
      .filter((c) => c.kind !== "direct")
      .filter((c) => showArchived || !c.archivedAt)
      .filter(
        (c) =>
          !q ||
          (c.name ?? "").includes(q) ||
          c.topic.toLowerCase().includes(query.toLowerCase()),
      )
      .sort(
        (a, b) =>
          Number(Boolean(b.member)) - Number(Boolean(a.member)) ||
          (a.name ?? "").localeCompare(b.name ?? ""),
      );
  }, [list, query, showArchived]);
  const direct = list
    .filter((c) => c.kind === "direct" && c.lastSequence > 0)
    .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
    .slice(0, 20);
  const open = (channel: Channel) =>
    router.push(paths.channel(organization.slug, channel.id));
  const join = (channel: Channel) =>
    mutateConfirmed({ type: "joinChannel", channelId: channel.id })
      .then(() => open(channel))
      .catch((e: unknown) =>
        toast({
          title: tr("Not joined"),
          type: "error",
          description: e instanceof Error ? e.message : undefined,
        }),
      );
  const archivedCount = list.filter(
    (c) => c.kind !== "direct" && c.archivedAt,
  ).length;
  const hasChannels = list.some((c) => c.kind !== "direct");
  const hasConversations = list.length > 0;
  const shown = channels.length;
  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title={tr("Channels")}
          icon={<Hash />}
          ownSearch={hasConversations}
          ownCreate
          meta={
            loaded &&
            hasChannels && (
              <span>
                {tr("{joined} joined · {total} in all", {
                  joined: list.filter((c) => c.kind !== "direct" && c.member)
                    .length,
                  total: list.filter((c) => c.kind !== "direct").length,
                })}
              </span>
            )
          }
          actions={
            <>
              {hasConversations && (
                <Button
                  variant="secondary"
                  aria-label={tr("Search messages")}
                  onClick={() => setSearching(true)}
                >
                  <Search className="size-3.5" aria-hidden />
                  <span className="max-md:hidden">{tr("Search messages")}</span>
                </Button>
              )}
              <Button
                variant="secondary"
                aria-label={tr("New message")}
                onClick={() => setMessaging(true)}
              >
                <MessageSquarePlus className="size-3.5" aria-hidden />
                <span className="max-md:hidden">{tr("New message")}</span>
              </Button>
              {hasChannels && (
                <Button
                  aria-label={tr("New channel")}
                  onClick={() => setCreating(true)}
                >
                  <Plus className="size-3.5" aria-hidden />
                  <span className="max-sm:hidden">{tr("New channel")}</span>
                </Button>
              )}
            </>
          }
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
            {/* Nothing to find yet: the empty state's one action. */}
            {hasChannels && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="relative min-w-48 flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    type="search"
                    aria-label={tr("Find a channel")}
                    placeholder={tr("Find a channel")}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="h-9 pl-9 text-[14px]"
                  />
                </div>
                {/* Only when there is something archived to show. */}
                {archivedCount > 0 && (
                  <label className="flex min-h-6 w-fit items-center gap-2 text-[13px] text-muted-foreground">
                    <Checkbox
                      checked={showArchived}
                      onCheckedChange={(checked) =>
                        setShowArchived(checked === true)
                      }
                    />
                    {tr("Show {count} archived", { count: archivedCount })}
                  </label>
                )}
              </div>
            )}
            {!loaded && !list.length ? null : shown ? (
              <ul
                aria-label={tr("Channels")}
                className="divide-y divide-border/70 rounded-xl bg-card shadow-(--shadow-border)"
              >
                {channels.map((c) => (
                  <ListRow
                    key={c.id}
                    href={paths.channel(organization.slug, c.id)}
                    leading={
                      c.kind === "private" ? (
                        <Lock className="text-muted-foreground" aria-hidden />
                      ) : (
                        <Hash className="text-muted-foreground" aria-hidden />
                      )
                    }
                    title={<span className="font-medium">{c.name}</span>}
                    meta={
                      c.topic ||
                      (c.kind === "private"
                        ? tr("Private channel")
                        : tr("Public channel"))
                    }
                    chips={
                      c.archivedAt ? (
                        <StatusChip tone="neutral" icon={<Archive />}>
                          {tr("Archived")}
                        </StatusChip>
                      ) : c.member ? (
                        <StatusChip tone="neutral" icon={<Check />}>
                          {tr("Joined")}
                        </StatusChip>
                      ) : undefined
                    }
                    actions={
                      !c.member && !c.archivedAt ? (
                        <Button
                          variant="secondary"
                          aria-label={tr("Join #{name}", {
                            name: c.name ?? "",
                          })}
                          onClick={() => join(c)}
                        >
                          {trc("channel", "Join")}
                        </Button>
                      ) : undefined
                    }
                  />
                ))}
              </ul>
            ) : (
              <EmptyState
                illustration="channels"
                title={query ? tr("No channel matches") : tr("No channels yet")}
                action={
                  <Button onClick={() => setCreating(true)}>
                    <Plus className="size-3.5" aria-hidden />{" "}
                    {tr("New channel")}
                  </Button>
                }
              />
            )}
            {direct.length > 0 && (
              <section aria-labelledby={directId}>
                <SectionCaption as="h2" count={direct.length}>
                  <span id={directId}>{tr("Direct messages")}</span>
                </SectionCaption>
                <ul className="divide-y divide-border/70 rounded-xl bg-card shadow-(--shadow-border)">
                  {direct.map((c) => (
                    <ListRow
                      key={c.id}
                      href={paths.channel(organization.slug, c.id)}
                      leading={
                        <Facepile
                          people={c.others.map((o) => ({
                            id: o.id,
                            name: memberName(o.id),
                            image:
                              directory.members.find((m) => m.id === o.id)
                                ?.image ?? null,
                          }))}
                          max={3}
                          size={20}
                        />
                      }
                      title={
                        <span className={cn(c.unread > 0 && "font-semibold")}>
                          {channelLabel(c, memberName)}
                        </span>
                      }
                      chips={
                        c.unread > 0 ? (
                          <span className="rounded-full bg-destructive px-1.5 text-[11px] leading-[18px] font-semibold text-white tabular-nums">
                            {c.unread}
                            <span className="sr-only">
                              {" "}
                              {c.unread === 1
                                ? trc("message", "unread")
                                : trc("messages", "unread")}
                            </span>
                          </span>
                        ) : undefined
                      }
                      time={
                        c.lastMessageAt
                          ? new Date(c.lastMessageAt).toISOString()
                          : undefined
                      }
                    />
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      </div>
      {searching && (
        <SearchPanel
          onClose={() => setSearching(false)}
          onOpen={(result: SearchResult) =>
            router.push(
              `${paths.channel(organization.slug, result.channelId)}?${result.message.threadRootId ? `thread=${result.message.threadRootId}&` : ""}message=${result.message.id}`,
            )
          }
        />
      )}
      {creating && <CreateChannelDialog onClose={() => setCreating(false)} />}
      {messaging && <NewMessageDialog onClose={() => setMessaging(false)} />}
    </div>
  );
}

const ORGANIZATION = "organization";

export function CreateChannelDialog({ onClose }: { onClose: () => void }) {
  const { organization, mutateConfirmed, projects, directory, memberName } =
    useWorkspace();
  const router = useRouter();
  const ids = { name: useId(), topic: useId() };
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [kind, setKind] = useState<"public" | "private">("public");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [projectId, setProjectId] = useState("");
  const [error, setError] = useState("");
  const normalized = normalizeChannelName(name);
  // One channel per dialog, however often it is submitted.
  const [channelId] = useState(() => crypto.randomUUID());
  const [sending, setSending] = useState(false);
  const create = () => {
    if (!normalized || sending) return;
    setError("");
    setSending(true);
    mutateConfirmed({
      type: "createChannel",
      channelId,
      kind,
      name: normalized,
      ...(topic.trim() ? { topic: topic.trim() } : {}),
      ...(projectId ? { home: { projectId } } : {}),
      ...(memberIds.length ? { memberIds } : {}),
    })
      .then(() => {
        onClose();
        router.push(paths.channel(organization.slug, channelId));
      })
      .catch((e: unknown) => {
        setSending(false);
        setError(
          e instanceof Error ? e.message : tr("The channel was not created."),
        );
      });
  };
  return (
    <Dialog
      title={tr("New channel")}
      onClose={onClose}
      onSubmit={create}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!normalized || sending}>
            {tr("Create channel")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label={tr("Name")}
          htmlFor={ids.name}
          hint={
            normalized && normalized !== name
              ? tr("Will be #{name}", { name: normalized })
              : tr("Lowercase, no spaces")
          }
        >
          <Input
            id={ids.name}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("e.g. payments")}
            data-autofocus
          />
        </Field>
        <Field label={tr("Topic")} htmlFor={ids.topic} optional>
          <Input
            id={ids.topic}
            value={topic}
            maxLength={250}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={tr("What this channel is for")}
          />
        </Field>
        <RadioCards
          legend={tr("Visibility")}
          name="channel-kind"
          value={kind}
          onChange={setKind}
          options={[
            {
              value: "public",
              label: tr("Public"),
              description: isMembersOnly(directory, projectId)
                ? tr("Anyone in the project can join.")
                : tr("Anyone in the organization can join."),
            },
            {
              value: "private",
              label: tr("Private"),
              description: tr("Only members can see it."),
            },
          ]}
        />
        {projects.filter((p) => !p.archivedAt).length > 0 && (
          <Field label={tr("Project")} optional>
            <Select
              value={projectId || ORGANIZATION}
              onValueChange={(value) => {
                const next = value === ORGANIZATION ? "" : value;
                setProjectId(next);
                if (!isMembersOnly(directory, next)) return;
                const people = peopleIn(directory, next);
                setMemberIds((ids) =>
                  ids.filter((id) => people.some((m) => m.id === id)),
                );
              }}
            >
              <SelectTrigger aria-label={tr("Project")} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ORGANIZATION}>
                  {tr("The whole organization")}
                </SelectItem>
                {projects
                  .filter((p) => !p.archivedAt)
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field label={tr("People")} optional>
          <div className="flex flex-wrap items-center gap-1.5">
            {memberIds.map((id) => (
              <span
                key={id}
                className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pr-2 pl-0.5 text-xs [--actor-ring:var(--muted)]"
              >
                <Actor userId={id} size={20} label="none" />
                {memberName(id)}
              </span>
            ))}
            <Popover
              width={280}
              trigger={(props) => (
                <Button {...props} size="sm" variant="secondary">
                  {tr("Add people")}
                </Button>
              )}
            >
              <PeoplePicker
                multiple
                projectId={projectId || null}
                value={memberIds}
                memberValue={(person) => person.id}
                onSelect={(id) =>
                  setMemberIds((ids) =>
                    ids.includes(id)
                      ? ids.filter((x) => x !== id)
                      : [...ids, id],
                  )
                }
              />
            </Popover>
          </div>
        </Field>
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export function NewMessageDialog({ onClose }: { onClose: () => void }) {
  const { organization, memberName, userId } = useWorkspace();
  const router = useRouter();
  const [people, setPeople] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const open = () => {
    if (!people.length || sending) return;
    setError("");
    setSending(true);
    // Opening the same people again returns the same conversation.
    callCapability<{ channelId: string }>("openDirectConversation", {
      organizationId: organization.id,
      userIds: people,
    })
      .then(({ channelId }) => {
        onClose();
        router.push(paths.channel(organization.slug, channelId));
      })
      .catch((e: unknown) => {
        setSending(false);
        setError(
          e instanceof Error ? e.message : tr("The conversation did not open."),
        );
      });
  };
  return (
    <Dialog
      title={tr("New message")}
      description={tr("Up to eight people.")}
      onClose={onClose}
      onSubmit={open}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!people.length || sending}>
            {tr("Open conversation")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {people.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {people.map((id) => (
              <span
                key={id}
                className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pr-2 pl-0.5 text-xs [--actor-ring:var(--muted)]"
              >
                <Actor userId={id} size={20} label="none" />
                {memberName(id)}
              </span>
            ))}
          </div>
        )}
        <div className="overflow-hidden rounded-xl ring-1 ring-foreground/10">
          <PeoplePicker
            multiple
            projectId={null}
            value={people}
            excludeIds={[userId]}
            memberValue={(person) => person.id}
            onSelect={(id) =>
              setPeople((ids) =>
                ids.includes(id)
                  ? ids.filter((x) => x !== id)
                  : [...ids, id].slice(0, 8),
              )
            }
          />
        </div>
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
