import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Outlet, useMatches } from "@tanstack/react-router";
import { FileQuestion, Search, ShieldCheck } from "lucide-react";
import { applicationRoleOf } from "@lictory/core/contracts/protocol";
import { paths } from "@lictory/core/lib/paths";
import { enabledTypes, type Project } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { DocumentSkeleton } from "@lictory/ui/skeleton";
import { MissingState } from "@lictory/ui/status-page";
import { toast } from "@lictory/ui/toast";
import { useMemberships } from "@lictory/platform/data/memberships";
import { hasProjectRows, isAlone } from "@lictory/platform/data/rows";
import {
  viewStatus,
  type ConnectionName,
} from "@lictory/platform/data/connection";
import {
  useSessionUser,
  useTwoFactorRequiredBy,
} from "@lictory/platform/lib/session";
import {
  Link,
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import {
  WorkspaceProvider,
  useOrganizationRows,
  useWorkspace,
  type Organization,
} from "@lictory/platform/components/workspace/provider";
import { Shell } from "@lictory/platform/components/shell/app-shell";
import {
  ConnectionNotice,
  ConnectionUnavailable,
  useConnectionBlocked,
} from "@lictory/platform/components/workspace/connection-notice";
import {
  ForgetWatcher,
  RecoveryWatcher,
} from "@lictory/platform/components/workspace/recovery";
import { PartGate } from "@lictory/platform/components/workspace/part-gate";
import { SetupContext } from "@lictory/platform/components/workspace/finish-setup";
import { SpacesProvider } from "@lictory/platform/components/spaces/store";
import { ReferencesProvider } from "@lictory/platform/components/references/data";
import {
  SyncIssue,
  isSyncBlocked,
} from "@lictory/platform/components/workspace/sync-issue";
import { useProject } from "@lictory/platform/components/workspace/project-gate";
import { WorkspaceNotFound } from "@lictory/platform/routes/errors";
import { DeletionScheduledNotice } from "@lictory/platform/components/settings/org-deletion";
import { Exports } from "@lictory/platform/components/settings/org-export";
import { PageTitle } from "@lictory/platform/routes/title";
import { useConnectionState } from "@rocicorp/zero/react";
import { tr, msg } from "@lictory/core/i18n/text";

// A just-created or just-joined organization reaches this browser a moment
// after the person navigates to it.
const ARRIVAL_GRACE_MS = 2500;
export const ACCESS_REMOVED = msg("Organization access has been removed.");

export function OrganizationLayout() {
  const { org } = useParams<{ org: string }>();
  const user = useSessionUser();
  const held = useTwoFactorRequiredBy();
  const router = useRouter();
  const { organizations, complete } = useMemberships();
  const blocked = useConnectionBlocked();
  const organization = organizations.find((o) => o.slug === org);
  // Organizations this route has shown, with the handle they had.
  const [shown, setShown] = useState<Readonly<Record<string, string>>>({});
  if (organization && shown[organization.id] !== organization.slug)
    setShown({ ...shown, [organization.id]: organization.slug });
  // Organizations the server confirmed while this page was open: if one
  // vanishes from my memberships, access was removed (or the organization
  // deleted). A membership the browser only remembers from an earlier visit
  // proves nothing; reopened after removal, the address is simply not found.
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  if (organization && complete && !confirmed.has(organization.id))
    setConfirmed(new Set([...confirmed, organization.id]));
  // The organization shown under this handle now has another one: it was
  // renamed, so follow it, keeping the rest of the address. (An address ahead
  // of the synchronized handle, right after renaming here, simply waits.)
  const renamed = organization
    ? undefined
    : organizations.find((o) => shown[o.id] === org && o.slug !== org);
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => {
    if (!renamed) return;
    // The address bar may already be ahead of this render's parameters.
    const [, current = "", ...rest] = pathname.split("/");
    if (current !== org) return;
    router.replace(
      [``, renamed.slug, ...rest].join("/") + (search ? `?${search}` : ""),
    );
  }, [renamed, org, pathname, search, router]);
  const lost =
    complete &&
    !organization &&
    !renamed &&
    [...confirmed].some((id) => !organizations.some((o) => o.id === id));
  const notified = useRef(false);
  useEffect(() => {
    if (!lost || notified.current) return;
    notified.current = true;
    toast({
      title: tr(ACCESS_REMOVED),
      type: "error",
      description: tr(
        "An administrator removed you, or the organization was deleted.",
      ),
      duration: 10000,
    });
    router.replace("/");
  }, [lost, router]);
  const [graceOver, setGraceOver] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setGraceOver(true), ARRIVAL_GRACE_MS);
    return () => clearTimeout(timer);
  }, [org]);
  if (!organization) {
    if (blocked && !complete) return <ConnectionUnavailable status={blocked} />;
    if (!complete || !graceOver || lost || renamed)
      return (
        <>
          <PageTitle />
          <DocumentSkeleton headerBar />
        </>
      );
    return <WorkspaceNotFound />;
  }
  // The server refuses this organization's data until the person turns on
  // two-factor authentication; say so instead of showing sync errors.
  if (held.some((o) => o.id === organization.id))
    return <TwoFactorRequired organizationName={organization.name} />;
  // Scheduled for deletion: locked for everyone until it is deleted or an
  // owner cancels (the server refuses its data either way).
  if (organization.deletion)
    return (
      <main className="min-h-dvh">
        <PageTitle
          title={tr("{organization} is scheduled for deletion", {
            organization: organization.name,
          })}
        />
        <DeletionScheduledNotice
          organization={{ ...organization, deletion: organization.deletion }}
          exports={<Exports organizationId={organization.id} />}
        />
      </main>
    );
  return (
    <OrganizationWorkspace
      key={organization.id}
      organization={organization}
      organizations={organizations}
      user={{
        name: user.name,
        email: user.email,
        image: user.image ?? null,
        handle: user.handle ?? null,
      }}
      userId={user.id}
    />
  );
}

const OnboardingSetup = lazy(() =>
  import("@lictory/platform/components/workspace/onboarding-setup").then(
    (m) => ({ default: m.OnboardingSetup }),
  ),
);

function OrganizationWorkspace({
  organization,
  organizations,
  user,
  userId,
}: {
  organization: Organization;
  organizations: Organization[];
  user: {
    name: string;
    email: string;
    image: string | null;
    handle: string | null;
  };
  userId: string;
}) {
  const { rows, complete, error } = useOrganizationRows(organization.id);
  const connection: ConnectionName = useConnectionState().name;
  const isAdmin = applicationRoleOf(organization.role) === "admin";
  const hasProjects = hasProjectRows(rows);
  const hasDirectory = rows.some((r) => r.type === "directory");
  const ready = complete || hasDirectory;
  // Setup is for the person who starts an organization, alone in it so far.
  // Someone among others may simply be in no project: Home says so.
  // (Archived projects still prove that the organization was configured.)
  const needsSetup = complete && !hasProjects && isAdmin && isAlone(rows);
  const [inSetup, setInSetup] = useState(false);
  if (needsSetup && !inSetup) setInSetup(true);
  const status = viewStatus(connection, complete);
  let content: ReactNode;
  if (!ready)
    content = isSyncBlocked(status) ? (
      <div className="flex min-h-dvh items-center justify-center">
        <SyncIssue status={status} error={error} />
      </div>
    ) : (
      <DocumentSkeleton headerBar />
    );
  else if (needsSetup || inSetup)
    content = (
      <SetupContext.Provider value={() => setInSetup(false)}>
        <Suspense fallback={<DocumentSkeleton headerBar />}>
          <OnboardingSetup />
        </Suspense>
      </SetupContext.Provider>
    );
  else
    content = (
      <Shell user={user}>
        <OrganizationPage />
      </Shell>
    );
  return (
    <WorkspaceProvider
      userId={userId}
      organization={organization}
      organizations={organizations}
      rows={rows}
      complete={complete}
      queryError={error}
    >
      <SpacesProvider>
        <ReferencesProvider>
          {content}
          {ready && <ConnectionNotice />}
          <RecoveryWatcher />
          <ForgetWatcher />
        </ReferencesProvider>
      </SpacesProvider>
    </WorkspaceProvider>
  );
}

// The page of an address, or that its part of Lictory is off here.
function OrganizationPage() {
  const part = useMatches({
    select: (matches) =>
      matches.map((m) => m.staticData.part).find((p) => p !== undefined),
  });
  return part ? (
    <PartGate part={part}>
      <Outlet />
    </PartGate>
  ) : (
    <Outlet />
  );
}

export function NotificationsRedirect() {
  const { organization } = useWorkspace();
  const router = useRouter();
  useEffect(() => {
    router.replace(paths.inbox(organization.slug, "updates"));
  }, [router, organization.slug]);
  return null;
}

// Refinement is home when the project reviews specifications; projects of
// plain delivery work open where that work happens, and a project of agents'
// tasks opens on them.
function projectHome(
  org: string,
  work: boolean,
  project: Project,
  delivery: Parameters<typeof enabledTypes>[0],
) {
  if (!work) return paths.items(org, project.key);
  if (enabledTypes(delivery, project.id).some((t) => t.hasSpecification))
    return paths.refinement(org, project.key);
  return paths.board(org, project.key);
}

export function ProjectIndexRedirect() {
  const { organization, delivery } = useWorkspace();
  const project = useProject();
  const router = useRouter();
  const home = projectHome(
    organization.slug,
    organization.parts.work,
    project,
    delivery,
  );
  useEffect(() => {
    router.replace(home);
  }, [router, home]);
  return null;
}

export function UnknownProjectRoute() {
  const project = useProject();
  const { organization } = useWorkspace();
  return (
    <MissingState
      illustration="search"
      icon={Search}
      title={tr("This page does not exist")}
      action={
        <Button
          variant="secondary"
          render={<Link href={paths.project(organization.slug, project.key)} />}
        >
          {tr("Back to {project}", { project: project.name })}
        </Button>
      }
    />
  );
}

// Unknown addresses inside an organization keep the shell around them.
export function OrganizationNotFound() {
  const { organization } = useWorkspace();
  return (
    <MissingState
      illustration="search"
      icon={FileQuestion}
      title={tr("This page does not exist")}
      action={
        <Button
          variant="secondary"
          render={<Link href={paths.inbox(organization.slug)} />}
        >
          {tr("Go to Inbox")}
        </Button>
      }
    >
      {tr("Check the address.")}
    </MissingState>
  );
}

function TwoFactorRequired({ organizationName }: { organizationName: string }) {
  const pathname = usePathname();
  return (
    <main className="min-h-dvh">
      <PageTitle title={tr("Two-factor authentication required")} />
      <MissingState
        icon={ShieldCheck}
        title={tr("Turn on two-factor authentication")}
        action={
          <Link
            href={`/account?returnTo=${encodeURIComponent(pathname)}#two-factor`}
            className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground focus-ring outline-none hover:bg-(--primary-hover)"
          >
            {tr("Set up two-factor authentication")}
          </Link>
        }
      >
        {tr("{organization} requires it for its members.", {
          organization: organizationName,
        })}
      </MissingState>
    </main>
  );
}
