import { BookOpen, Lock } from "lucide-react";
import type {
  Directory,
  SpaceAccessLevel,
} from "@lictory/core/contracts/protocol";
import { cn } from "@lictory/core/lib/utils";
import type { Space } from "@lictory/platform/data/spaces";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

// Names and explanations shared by every Spaces surface, so the sidebar, the
// space home, creation and settings describe homes and access the same way.

// A small, recognizable set; a space without one shows a book.
export const spaceIcons = [
  "📘",
  "📚",
  "🧭",
  "🛠️",
  "🧪",
  "💡",
  "📐",
  "🗂️",
  "🧩",
  "🚀",
  "📝",
  "🔐",
] as const;

export function SpaceIcon({
  space,
  className,
}: {
  space: Pick<Space, "icon" | "accessMode">;
  className?: string;
}) {
  // Decorative: the space's name always sits next to it.
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid size-4 shrink-0 place-items-center text-[13px] leading-none",
        className,
      )}
    >
      {space.icon ? (
        <span>{space.icon}</span>
      ) : (
        <BookOpen className="size-4 text-muted-foreground" />
      )}
      {space.accessMode === "restricted" && (
        <Lock className="absolute -right-1 -bottom-1 size-2.5 rounded-sm bg-background text-muted-foreground" />
      )}
    </span>
  );
}

type Roster = Pick<Directory, "projects" | "teams">;

export type SpaceHome = {
  kind: "organization" | "project" | "team";
  // A project or team that is not in the directory has no name here.
  // "Payments", "Checkout team · Payments", or the organization's name.
  label: string;
  projectName?: string;
  teamName?: string;
  // Of a members-only project: the rest of the organization sees nothing.
  closed?: boolean;
};

export function homeOf(
  space: Pick<Space, "projectId" | "teamId">,
  roster: Roster,
  organizationName: string,
): SpaceHome {
  const project = roster.projects.find((p) => p.id === space.projectId);
  const team = roster.teams.find((t) => t.id === space.teamId);
  const closed = project?.visibility === "members";
  if (space.teamId)
    return {
      kind: "team",
      label: `${team?.name ?? tr("Team")} · ${project?.name ?? tr("Project")}`,
      projectName: project?.name,
      teamName: team?.name,
      closed,
    };
  if (space.projectId)
    return {
      kind: "project",
      label: project?.name ?? tr("Project"),
      projectName: project?.name,
      closed,
    };
  return { kind: "organization", label: organizationName };
}

// Who reads a space beyond its members: the organization, or only the project
// when the project is members-only.
export const viewersOf = (home: SpaceHome, organizationName: string) =>
  home.closed ? (home.projectName ?? tr("the project")) : organizationName;

// Who gets what from the home while a space is Inherited.
export function inheritedAccess(home: SpaceHome, organizationName: string) {
  switch (home.kind) {
    case "organization":
      return tr("Everyone in {organization} can edit.", {
        organization: organizationName,
      });
    case "project":
      if (home.closed)
        return home.projectName
          ? tr("Members of {project} can edit. Nobody else sees it.", {
              project: home.projectName,
            })
          : tr("Members of the project can edit. Nobody else sees it.");
      return home.projectName
        ? tr(
            "Members of {project} can edit. Everyone else in {organization} can view.",
            { project: home.projectName, organization: organizationName },
          )
        : tr(
            "Members of the project can edit. Everyone else in {organization} can view.",
            { organization: organizationName },
          );
    case "team":
      return home.teamName
        ? tr(
            "Members of the {team} team can edit. Everyone else in {organization} can view.",
            {
              team: home.teamName,
              organization: viewersOf(home, organizationName),
            },
          )
        : tr(
            "Members of the team can edit. Everyone else in {organization} can view.",
            { organization: viewersOf(home, organizationName) },
          );
  }
}

export function accessSummary(
  space: Pick<Space, "accessMode" | "projectId" | "teamId">,
  home: SpaceHome,
  organizationName: string,
  grantCount: number,
) {
  const base =
    space.accessMode === "restricted"
      ? tr("Restricted: only people with named access can open it.")
      : inheritedAccess(home, organizationName);
  if (!grantCount) return base;
  const named = tr(
    {
      one: "{count} person has named access.",
      other: "{count} people have named access.",
    },
    { count: grantCount },
  );
  return `${base} ${named}`;
}

export const levelLabels: Record<SpaceAccessLevel, Message> = {
  view: msg("Can view"),
  comment: msg("Can comment"),
  edit: msg("Can edit"),
};

export const levelDescriptions: Record<SpaceAccessLevel, Message> = {
  view: msg("Read pages and their history."),
  comment: msg("Read and take part in discussions."),
  edit: msg("Create, move and publish pages."),
};

export const publishingDescriptions = {
  direct: msg("Editors publish straight to the page."),
  reviewed: msg("Changes publish after a review approves them."),
} as const;

// What open blocking discussions hold back: merging, never a Direct space's
// Publish.
export function blockingEffect(space: Pick<Space, "publishing">) {
  return space.publishing === "reviewed"
    ? tr("Blocking discussions stop changes from merging.")
    : tr(
        "Blocking discussions stop pull requests from merging, not publishing.",
      );
}

export function blockingSummary(
  space: Pick<Space, "publishing">,
  count: number,
) {
  return space.publishing === "reviewed"
    ? tr(
        {
          one: "{count} blocking: blocks merging",
          other: "{count} blocking: blocks merging",
        },
        { count },
      )
    : tr(
        {
          one: "{count} blocking: blocks merging pull requests",
          other: "{count} blocking: blocks merging pull requests",
        },
        { count },
      );
}
