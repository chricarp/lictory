import { lazy, Suspense } from "react";
import { Outlet, useLoaderData } from "@tanstack/react-router";
import { parseAppearance, parseTheme } from "@lictory/core/lib/appearance";
import { paths } from "@lictory/core/lib/paths";
import { DocumentSkeleton } from "@lictory/ui/skeleton";
import { AppearanceProvider } from "@lictory/platform/components/app/appearance-provider";
import { PostHogIdentity } from "@lictory/platform/components/app/posthog-identity";
import { DesktopConnector } from "@lictory/platform/components/app/desktop-connector";
import { authClient } from "@lictory/platform/lib/auth-client";
import { Redirect } from "@lictory/platform/lib/navigation";
import { useSessionState, useSessionUser } from "@lictory/platform/lib/session";
import { WorkspaceDataProvider } from "@lictory/platform/data/zero";
import { useMemberships } from "@lictory/platform/data/memberships";
import { PageTitle } from "@lictory/platform/routes/title";
import {
  ConnectionUnavailable,
  useConnectionBlocked,
} from "@lictory/platform/components/workspace/connection-notice";
import { tr } from "@lictory/core/i18n/text";

// Shown only to someone without an organization: its own chunk (it animates
// with motion), so the layout every signed-in page loads stays without it.
const OnboardingEntry = lazy(() =>
  import("@lictory/platform/components/workspace/onboarding-entry").then(
    (module) => ({ default: module.OnboardingEntry }),
  ),
);

// Everything behind sign-in. The route guard has already required a session
// and a handle; this keeps the person's appearance and their own Zero client.
export function AppLayout() {
  const state = useSessionState();
  const user = state.session?.user;
  if (!user) {
    const here = `${window.location.pathname}${window.location.search}`;
    return (
      <Redirect href={`/sign-in?callbackUrl=${encodeURIComponent(here)}`} />
    );
  }
  return (
    <AppearanceProvider
      initial={parseAppearance(user.appearance)}
      initialTheme={parseTheme(user.theme)}
    >
      <PostHogIdentity userId={user.id} />
      <WorkspaceDataProvider key={user.id} userId={user.id}>
        <DesktopConnector />
        <div className="min-h-dvh bg-background">
          <Outlet />
        </div>
      </WorkspaceDataProvider>
    </AppearanceProvider>
  );
}

type Invite = {
  id: string;
  organizationName: string;
  organizationId: string;
  status: string;
  expiresAt: Date | string;
};

// Pending invitations for the entry page; an unavailable list only hides the
// shortcut, joining still works from the invitation email.
export async function loadInvitations(): Promise<Invite[]> {
  try {
    const result = await authClient.organization.listUserInvitations();
    const now = Date.now();
    return (result.data ?? []).filter(
      (i) => i.status === "pending" && new Date(i.expiresAt).getTime() > now,
    );
  } catch {
    return [];
  }
}

// Entry point: land in the first organization, or create or join one.
export function AppIndex() {
  const user = useSessionUser();
  const invitations: Invite[] | undefined = useLoaderData({ strict: false });
  const { organizations, complete } = useMemberships();
  const blocked = useConnectionBlocked();
  const first = organizations[0];
  if (first) return <Redirect href={paths.org(first.slug)} />;
  if (!complete)
    return blocked ? (
      <ConnectionUnavailable status={blocked} />
    ) : (
      <DocumentSkeleton headerBar />
    );
  return (
    <>
      <PageTitle title={tr("Welcome to Lictory")} />
      <Suspense fallback={<DocumentSkeleton headerBar />}>
        <OnboardingEntry
          userId={user.id}
          userName={user.name}
          email={user.email}
          invitations={invitations ?? []}
        />
      </Suspense>
    </>
  );
}
