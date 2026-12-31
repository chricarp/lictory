import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { Check, Loader2, Plus, UserMinus } from "lucide-react";
import {
  spaceAccessLevels,
  spaceLevelAtLeast,
  type Command,
  type Directory,
  type SpaceAccessLevel,
  type SpaceAccessMode,
  type SpacePublishing,
} from "@lictory/core/contracts/protocol";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Textarea as TextareaPrimitive } from "@ui-sdk/react/textarea";
import { Input } from "@lictory/ui/input";
import { Popover } from "@lictory/ui/popover";
import { Tooltip } from "@lictory/ui/tooltip";
import { Avatar, Badge } from "@lictory/ui/primitives";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { useRouter } from "@lictory/platform/lib/navigation";
import {
  slugPattern,
  type Space,
  type SpaceGrant,
} from "@lictory/platform/data/spaces";
import { PeoplePicker } from "@lictory/platform/components/ui/people-picker";
import { peopleIn } from "@lictory/platform/components/workspace/readers";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  ReadOnlyNotice,
  SettingsGroup,
} from "@lictory/platform/components/workspace/settings-section";
import {
  useSpaceGrants,
  useSpaces,
} from "@lictory/platform/components/spaces/store";
import { useSpace } from "@lictory/platform/components/spaces/space-gate";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import {
  Dialog,
  SegmentedChoice,
} from "@lictory/platform/components/spaces/dialog";
import {
  HomeFields,
  IconPicker,
  homeChoice,
  type HomeChoice,
} from "@lictory/platform/components/spaces/space-fields";
import {
  SpaceIcon,
  homeOf,
  inheritedAccess,
  levelLabels,
  publishingDescriptions,
  viewersOf,
  type SpaceHome,
} from "@lictory/platform/components/spaces/space-meta";
import { errorText, tr, trc } from "@lictory/core/i18n/text";

// Every setting saves the same way: as soon as it changes (text when the
// field is left or Enter is pressed), with its state beside it: "Saving…",
// then "Saved", or the server's refusal underneath. Settings are decisions
// the server confirms before they show: nothing here is predicted. Changes
// that take access away ask first.

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string };

function useSaving() {
  const { mutateConfirmed } = useWorkspace();
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  useEffect(() => {
    if (state.kind !== "saved") return;
    const timer = window.setTimeout(() => setState({ kind: "idle" }), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);
  const run = useCallback(
    async (command: Command) => {
      setState({ kind: "saving" });
      try {
        await mutateConfirmed(command);
        setState({ kind: "saved" });
        return true;
      } catch (e) {
        setState({
          kind: "error",
          message: errorText(e, tr("The change was not saved.")),
        });
        return false;
      }
    },
    [mutateConfirmed],
  );
  return {
    run,
    state,
    pending: state.kind === "saving",
    error: state.kind === "error" ? state.message : undefined,
  };
}

// Beside a setting's label: whether its last change is being saved or was.
function SaveStatus({ state }: { state: SaveState }) {
  return (
    <span
      role="status"
      className="inline-flex h-5 shrink-0 items-center gap-1 text-xs text-muted-foreground"
    >
      {state.kind === "saving" && (
        <>
          <Loader2 className="size-3 motion-safe:animate-spin" aria-hidden />
          {tr("Saving…")}
        </>
      )}
      {state.kind === "saved" && (
        <>
          <Check className="size-3 text-success" aria-hidden />
          {tr("Saved")}
        </>
      )}
    </span>
  );
}

// A field's text while it is being edited, following the server's value
// whenever the person has not changed it.
function useServerDraft<T>(value: T) {
  const [draft, setDraft] = useState(value);
  const [base, setBase] = useState(value);
  if (!Object.is(value, base)) {
    setBase(value);
    if (Object.is(draft, base)) setDraft(value);
  }
  return [draft, setDraft] as const;
}

export function SpaceSettings() {
  const space = useSpace();
  const { levelOf, canManageSpace } = useSpaces();
  const canEditDetails =
    spaceLevelAtLeast(levelOf(space.id), "edit") && !space.archivedAt;
  const manage = canManageSpace(space);
  const org = useWorkspace().organization.slug;
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={tr("Space settings")}
        icon={<SpaceIcon space={space} className="text-sm" />}
        back={{
          label: tr("Back to {space}", { space: space.name }),
          href: paths.space(org, space.slug),
        }}
        breadcrumbs={[
          { label: tr("Spaces"), href: paths.spaces(org) },
          { label: space.name, href: paths.space(org, space.slug) },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 pt-2 pb-16 sm:px-8 sm:pt-4">
          {!manage && (
            <div className="mt-5">
              <ReadOnlyNotice>
                {canEditDetails
                  ? tr(
                      "Only space administrators can change location, publishing and access.",
                    )
                  : tr("Ask a space administrator to change these settings.")}
              </ReadOnlyNotice>
            </div>
          )}
          <div className="mt-8 space-y-9">
            <DetailsSection space={space} canEdit={canEditDetails} />
            <LocationSection
              space={space}
              canEdit={manage && !space.archivedAt}
            />
            <AccessSection
              space={space}
              canEdit={manage && !space.archivedAt}
            />
            <ArchiveSection space={space} canEdit={manage} />
          </div>
        </div>
      </div>
    </div>
  );
}

// One group of settings: a quiet label over a card whose rows are divided
// by hairlines.
function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-border overflow-clip rounded-xl border border-transparent bg-card shadow-(--shadow-border)">
      {children}
    </div>
  );
}

// A labelled setting with its save state on the label's line.
function Setting({
  label,
  htmlFor,
  optional,
  status,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  optional?: boolean;
  status: SaveState;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={htmlFor} className="text-xs font-medium">
          {label}
          {optional && (
            <span className="font-normal text-muted-foreground">
              {" "}
              {tr("(optional)")}
            </span>
          )}
        </label>
        <SaveStatus state={status} />
      </div>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <InlineError>{error}</InlineError>
    </div>
  );
}

const field = "border-input focus-visible:border-ring disabled:opacity-60";

function DetailsSection({
  space,
  canEdit,
}: {
  space: Space;
  canEdit: boolean;
}) {
  const { organization } = useWorkspace();
  const router = useRouter();
  const nameSave = useSaving();
  const slugSave = useSaving();
  const descriptionSave = useSaving();
  const ids = { name: useId(), slug: useId(), description: useId() };
  const [name, setName] = useServerDraft(space.name);
  const [slug, setSlug] = useServerDraft(space.slug);
  const [description, setDescription] = useServerDraft(space.description ?? "");
  const slugValid = slugPattern.test(slug);
  const saveName = () => {
    const next = name.trim();
    if (!next) return setName(space.name);
    if (next !== space.name)
      void nameSave.run({ type: "updateSpace", spaceId: space.id, name: next });
  };
  const saveSlug = async () => {
    if (!slugValid || slug === space.slug) return;
    const ok = await slugSave.run({
      type: "updateSpace",
      spaceId: space.id,
      slug,
    });
    if (ok) router.replace(paths.spaceSettings(organization.slug, slug));
  };
  const saveDescription = () => {
    const next = description.trim();
    if (next !== (space.description ?? ""))
      void descriptionSave.run({
        type: "updateSpace",
        spaceId: space.id,
        description: next || null,
      });
  };
  // Enter saves a one-line field (by leaving it), Escape puts it back.
  const keys =
    (revert: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.currentTarget.blur();
      } else if (e.key === "Escape") {
        revert();
        e.currentTarget.blur();
      }
    };
  return (
    <SettingsGroup title={tr("Details")}>
      <Panel>
        <div className="space-y-4 px-4 py-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Setting
              label={tr("Name")}
              htmlFor={ids.name}
              status={nameSave.state}
              error={nameSave.error}
            >
              <div className="flex items-center gap-2">
                <IconPicker
                  value={space.icon}
                  onChange={(icon) =>
                    void nameSave.run({
                      type: "updateSpace",
                      spaceId: space.id,
                      icon,
                    })
                  }
                  disabled={!canEdit}
                  className={cn("size-9 text-lg", field)}
                />
                <Input
                  id={ids.name}
                  value={name}
                  maxLength={120}
                  disabled={!canEdit}
                  className={cn("h-9 text-sm", field)}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={saveName}
                  onKeyDown={keys(() => setName(space.name))}
                />
              </div>
            </Setting>
            <Setting
              label={tr("Address")}
              htmlFor={ids.slug}
              status={slugSave.state}
              error={slugSave.error}
              hint={
                slugValid ? (
                  `/${organization.slug}/spaces/${slug}`
                ) : (
                  <span className="text-destructive">
                    {tr("Use lowercase letters, digits and single hyphens.")}
                  </span>
                )
              }
            >
              <Input
                id={ids.slug}
                value={slug}
                maxLength={60}
                disabled={!canEdit}
                className={cn("h-9 text-sm", field)}
                aria-invalid={!slugValid}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
                onBlur={() => void saveSlug()}
                onKeyDown={keys(() => setSlug(space.slug))}
              />
            </Setting>
          </div>
          <Setting
            label={tr("Description")}
            htmlFor={ids.description}
            optional
            status={descriptionSave.state}
            error={descriptionSave.error}
          >
            <TextareaPrimitive
              id={ids.description}
              value={description}
              maxLength={2000}
              rows={2}
              disabled={!canEdit}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={saveDescription}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setDescription(space.description ?? "");
                  e.currentTarget.blur();
                }
              }}
              className={cn(
                "w-full resize-y rounded-md border border-input bg-card px-3.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/15 touch:text-base",
                field,
              )}
            />
          </Setting>
        </div>
      </Panel>
    </SettingsGroup>
  );
}

function LocationSection({
  space,
  canEdit,
}: {
  space: Space;
  canEdit: boolean;
}) {
  const { organization, directory } = useWorkspace();
  const location = useSaving();
  const publishing = useSaving();
  const [moving, setMoving] = useState<HomeChoice>();
  const current = homeChoice(space.projectId, space.teamId);
  const move = (home: HomeChoice) =>
    void location.run({
      type: "updateSpace",
      spaceId: space.id,
      home: home.projectId
        ? home.teamId
          ? { projectId: home.projectId, teamId: home.teamId }
          : { projectId: home.projectId }
        : {},
    });
  const next = moving && homeOf(moving, directory, organization.name);
  return (
    <SettingsGroup title={tr("Location & publishing")}>
      <Panel>
        <div className="space-y-1 px-4 py-3.5">
          <HomeFields
            inline
            value={current}
            disabled={!canEdit || location.pending}
            status={<SaveStatus state={location.state} />}
            onChange={(home) => {
              if (
                home.projectId === space.projectId &&
                home.teamId === space.teamId
              )
                return;
              // While access is inherited, the location decides who edits.
              if (space.accessMode === "inherited") setMoving(home);
              else move(home);
            }}
          />
          <InlineError>{location.error}</InlineError>
        </div>
        <div className="space-y-1 px-4 py-3.5">
          <SegmentedChoice<SpacePublishing>
            label={trc("noun", "Publishing")}
            name="space-publishing-setting"
            value={space.publishing}
            disabled={!canEdit || publishing.pending}
            status={<SaveStatus state={publishing.state} />}
            onChange={(value) =>
              void publishing.run({
                type: "updateSpace",
                spaceId: space.id,
                publishing: value,
              })
            }
            options={[
              {
                value: "direct",
                label: trc("publishing", "Direct"),
                description: tr(publishingDescriptions.direct),
              },
              {
                value: "reviewed",
                label: trc("publishing", "Reviewed"),
                description: tr(publishingDescriptions.reviewed),
              },
            ]}
          />
          <InlineError>{publishing.error}</InlineError>
        </div>
      </Panel>
      {moving && next && (
        <Dialog
          title={tr("Move {space} to {location}?", {
            space: space.name,
            location: next.label,
          })}
          description={inheritedAccess(next, organization.name)}
          onClose={() => setMoving(undefined)}
          width="max-w-md"
          footer={
            <>
              <Button variant="ghost" onClick={() => setMoving(undefined)}>
                {tr("Cancel")}
              </Button>
              <Button
                data-autofocus
                onClick={() => {
                  setMoving(undefined);
                  move(moving);
                }}
              >
                {tr("Move space")}
              </Button>
            </>
          }
        >
          <p className="text-[13px] text-muted-foreground">
            {tr("People with named access keep it.")}
          </p>
        </Dialog>
      )}
    </SettingsGroup>
  );
}

// The level a person has from the location while access is inherited:
// members of the location edit, everyone else in the organization views.
// Mirrors the server's rule for display; the server decides.
function inheritedLevel(
  space: Space,
  directory: Pick<
    Directory,
    "members" | "projects" | "projectMembers" | "teams"
  >,
  userId: string,
): SpaceAccessLevel | null {
  if (space.accessMode === "restricted") return null;
  if (!peopleIn(directory, space.projectId).some((m) => m.id === userId))
    return null;
  if (space.teamId)
    return directory.teams
      .find((t) => t.id === space.teamId)
      ?.memberIds.includes(userId)
      ? "edit"
      : "view";
  if (space.projectId)
    return directory.projectMembers.some(
      (m) => m.projectId === space.projectId && m.userId === userId,
    )
      ? "edit"
      : "view";
  return "edit";
}

const rank = (level: SpaceAccessLevel | null) =>
  level ? spaceAccessLevels.indexOf(level) : -1;

function inheritedSource(
  level: SpaceAccessLevel,
  home: SpaceHome,
  organizationName: string,
) {
  if (level === "view")
    return tr("as everyone in {organization}", {
      organization: viewersOf(home, organizationName),
    });
  if (home.kind === "team")
    return home.teamName
      ? tr("member of the {team} team", { team: home.teamName })
      : tr("member of the team");
  if (home.kind === "project" && !home.projectName)
    return tr("member of the project");
  return tr("member of {name}", {
    name: home.projectName ?? organizationName,
  });
}

// The same, as what someone keeps without named access.
function inheritedKept(
  name: string,
  effective: SpaceAccessLevel,
  home: SpaceHome,
  organizationName: string,
) {
  const level = tr(levelLabels[effective]);
  if (effective === "view")
    return tr("{name} keeps “{level}” as everyone in {organization}.", {
      name,
      level,
      organization: viewersOf(home, organizationName),
    });
  if (home.kind === "team")
    return home.teamName
      ? tr("{name} keeps “{level}” member of the {team} team.", {
          name,
          level,
          team: home.teamName,
        })
      : tr("{name} keeps “{level}” member of the team.", { name, level });
  if (home.kind === "project" && !home.projectName)
    return tr("{name} keeps “{level}” member of the project.", { name, level });
  return tr("{name} keeps “{level}” member of {place}.", {
    name,
    level,
    place: home.projectName ?? organizationName,
  });
}

function AccessSection({ space, canEdit }: { space: Space; canEdit: boolean }) {
  const { organization, directory } = useWorkspace();
  const grants = useSpaceGrants(space.id);
  const mode = useSaving();
  const adding = useSaving();
  const [confirmRestrict, setConfirmRestrict] = useState(false);
  const home = homeOf(space, directory, organization.name);
  const people = grants
    .map((g) => ({
      grant: g,
      member: directory.members.find((m) => m.id === g.userId),
    }))
    .sort((a, b) => (a.member?.name ?? "").localeCompare(b.member?.name ?? ""));
  const switchMode = (accessMode: SpaceAccessMode) => {
    if (accessMode === space.accessMode) return;
    if (accessMode === "restricted") setConfirmRestrict(true);
    else
      void mode.run({
        type: "setSpaceAccessMode",
        spaceId: space.id,
        accessMode,
      });
  };
  return (
    <SettingsGroup title={tr("Access")}>
      <Panel>
        <div className="space-y-1 px-4 py-3.5">
          <SegmentedChoice<SpaceAccessMode>
            label={tr("Access mode")}
            name="space-access-setting"
            value={space.accessMode}
            disabled={!canEdit || mode.pending}
            status={<SaveStatus state={mode.state} />}
            onChange={switchMode}
            options={[
              {
                value: "inherited",
                label: tr("Inherited"),
                description: inheritedAccess(home, organization.name),
              },
              {
                value: "restricted",
                label: tr("Restricted"),
                description: tr("Only people with named access can open it."),
              },
            ]}
          />
          <InlineError>{mode.error}</InlineError>
        </div>
        <div>
          <div className="flex min-h-12 items-center gap-3 px-4 py-2">
            <h3 className="mr-auto text-xs font-medium">
              {tr("Named access")}
              {people.length > 0 && (
                <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                  {people.length}
                </span>
              )}
            </h3>
            <SaveStatus state={adding.state} />
            {canEdit && (
              <Popover
                width={280}
                align="end"
                trigger={(props) => (
                  <Button {...props} size="sm" variant="secondary">
                    <Plus className="size-3.5" aria-hidden /> {tr("Add people")}
                  </Button>
                )}
              >
                <PeoplePicker
                  title={tr("Give access")}
                  excludeIds={grants.map((g) => g.userId)}
                  onSelect={(id) =>
                    void adding.run({
                      type: "setSpaceGrant",
                      spaceId: space.id,
                      userId: id,
                      level: "view",
                    })
                  }
                />
              </Popover>
            )}
          </div>
          {adding.error && (
            <div className="px-4 pb-3">
              <InlineError>{adding.error}</InlineError>
            </div>
          )}
          {people.length === 0 ? (
            <p className="px-4 pb-4 text-xs text-muted-foreground">
              {tr("Nobody yet")}
            </p>
          ) : (
            <ul className="divide-y divide-border border-t">
              {people.map(({ grant, member }) => (
                <GrantRow
                  key={grant.id}
                  space={space}
                  grant={grant}
                  name={member?.name ?? tr("Former member")}
                  email={member?.email}
                  image={member?.image}
                  home={home}
                  canEdit={canEdit}
                />
              ))}
            </ul>
          )}
        </div>
      </Panel>
      {confirmRestrict && (
        <Dialog
          title={tr("Restrict {space}?", { space: space.name })}
          description={tr(
            "Members of {home} lose access unless named. You keep edit access.",
            { home: home.label },
          )}
          onClose={() => setConfirmRestrict(false)}
          width="max-w-md"
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmRestrict(false)}>
                {tr("Cancel")}
              </Button>
              <Button
                data-autofocus
                disabled={mode.pending}
                onClick={() => {
                  setConfirmRestrict(false);
                  void mode.run({
                    type: "setSpaceAccessMode",
                    spaceId: space.id,
                    accessMode: "restricted",
                  });
                }}
              >
                {tr("Restrict access")}
              </Button>
            </>
          }
        >
          <p className="text-[13px] text-muted-foreground">
            {people.length === 0
              ? tr("Nobody else has named access yet.")
              : tr(
                  {
                    one: "{count} person keeps their named access.",
                    other: "{count} people keep their named access.",
                  },
                  { count: people.length },
                )}
          </p>
        </Dialog>
      )}
    </SettingsGroup>
  );
}

// One person with named access: what they can do in the end and why
// ("Can edit · member of Payments", "Can comment · named access"), the
// named level, and removing it with what remains said beforehand.
function GrantRow({
  space,
  grant,
  name,
  email,
  image,
  home,
  canEdit,
}: {
  space: Space;
  grant: SpaceGrant;
  name: string;
  email?: string;
  image?: string | null;
  home: SpaceHome;
  canEdit: boolean;
}) {
  const { organization, directory, userId } = useWorkspace();
  const save = useSaving();
  const inherited = inheritedLevel(space, directory, grant.userId);
  const named = rank(grant.level) > rank(inherited);
  const effective = named ? grant.level : inherited!;
  const source = named
    ? tr("named access")
    : inheritedSource(effective, home, organization.name);
  const without = !named
    ? inheritedKept(name, effective, home, organization.name)
    : inherited
      ? tr("Without it, {name} can only view.", { name })
      : tr("Without it, {name} loses access.", { name });
  const set = (level: SpaceAccessLevel | null) =>
    void save.run({
      type: "setSpaceGrant",
      spaceId: space.id,
      userId: grant.userId,
      level,
    });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-[13px]">
      <Avatar userId={grant.userId} image={image} name={name} size="md" />
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 font-medium">
            {name}
            {grant.userId === userId && (
              <span className="font-normal text-muted-foreground">
                {" "}
                {tr("(you)")}
              </span>
            )}
          </span>
          {email && (
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {email}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            {tr(levelLabels[effective])}
          </span>{" "}
          · {source}
          {named && (
            <>
              {" "}
              ({inherited ? tr("otherwise can view") : tr("their only access")})
            </>
          )}
        </p>
        <InlineError>{save.error}</InlineError>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {grant.userId === userId && grant.grantedById === userId && (
          <Badge tone="info">{tr("Self-granted · audited")}</Badge>
        )}
        <SaveStatus state={save.state} />
        <DropdownSelect
          size="sm"
          className={cn("w-auto min-w-32", field)}
          aria-label={tr("Named access of {name}", { name })}
          disabled={!canEdit || save.pending}
          value={grant.level}
          onValueChange={(value) => set(value as SpaceAccessLevel)}
        >
          {(["view", "comment", "edit"] as const).map((level) => (
            <DropdownSelectOption key={level} value={level}>
              {tr(levelLabels[level])}
            </DropdownSelectOption>
          ))}
        </DropdownSelect>
        {canEdit && (
          <Tooltip label={tr("Remove named access. {without}", { without })}>
            <Button
              size="icon"
              variant="ghost"
              aria-label={tr("Remove {name}’s named access", { name })}
              aria-description={without}
              disabled={save.pending}
              onClick={() => set(null)}
            >
              <UserMinus className="size-4" aria-hidden />
            </Button>
          </Tooltip>
        )}
      </div>
    </li>
  );
}

function ArchiveSection({
  space,
  canEdit,
}: {
  space: Space;
  canEdit: boolean;
}) {
  const save = useSaving();
  const archived = Boolean(space.archivedAt);
  return (
    <SettingsGroup title={trc("noun", "Archive")}>
      <Panel>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5">
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-xs font-medium">
              {archived
                ? tr("This space is archived")
                : tr("Archive this space")}
            </p>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              {archived
                ? tr("Hidden from navigation, its pages read-only.")
                : tr("Hides it from navigation and makes its pages read-only.")}
            </p>
          </div>
          <SaveStatus state={save.state} />
          {canEdit && (
            <Button
              size="sm"
              variant="secondary"
              disabled={save.pending}
              onClick={() =>
                void save.run({
                  type: "archiveSpace",
                  spaceId: space.id,
                  archived: !archived,
                })
              }
            >
              {archived ? tr("Restore space") : tr("Archive space")}
            </Button>
          )}
        </div>
        {save.error && (
          <div className="px-4 py-3">
            <InlineError>{save.error}</InlineError>
          </div>
        )}
      </Panel>
    </SettingsGroup>
  );
}
