import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { safeCallbackPath } from "@lictory/core/lib/paths";
import {
  DocumentSkeleton,
  ItemSkeleton,
  ListSkeleton,
  SettingsSectionSkeleton,
} from "@lictory/ui/skeleton";
import {
  loadSession,
  ServerUnreachableError,
  type Session,
} from "@lictory/platform/lib/session";
import type { Part } from "@lictory/core/contracts/parts";
import { Redirect } from "@lictory/platform/lib/navigation";
import { LoadingScreen, RootLayout } from "@lictory/platform/routes/root";
import {
  RootError,
  WorkspaceError,
  WorkspaceNotFound,
} from "@lictory/platform/routes/errors";

// Only the route tree, the root layout and the session check load with the
// entry: every layout and page, including the signed-in shell (Zero, the
// sidebar, the workspace providers), is its own chunk, so the sign-in page
// downloads none of it. Layout chunks load in parallel with the session
// check; their pending components are the ones each route already shows.
const appModule = () => import("@lictory/platform/routes/app");
const onboardingModule = () => import("@lictory/platform/routes/onboarding");
const organizationModule = () =>
  import("@lictory/platform/routes/organization");
const projectModule = () => import("@lictory/platform/routes/project");
const authModule = () => import("@lictory/platform/routes/auth");

// URL map (app host): /{org}/... workspace, /account, /new-organization,
// /invitation, /admin (instance administration), account flows at the top
// level. Workspace data comes from Zero,
// so routes load code, never data: pending skeletons cover chunk loading.

const here = (location: { pathname: string; searchStr: string }) =>
  `${location.pathname}${location.searchStr}`;

const rootRoute = createRootRoute({
  component: RootLayout,
  pendingComponent: LoadingScreen,
  errorComponent: RootError,
  notFoundComponent: WorkspaceNotFound,
});

// Links from before the app moved to its own host.
const legacyAppRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app/$",
  beforeLoad: ({ location }) => {
    throw redirect({ href: safeCallbackPath(here(location)), replace: true });
  },
});

// Account pages render without the session: a signed-out person always gets
// the form, however long the session check takes. A check that answers
// within this grace period still decides first (configured providers, or a
// signed-in person continuing to the app) so the common case neither flashes
// the form nor shifts the page; a slower one finishes in the background.
const authGraceMs = 300;
const stillChecking = Symbol("still checking");
async function withinGrace<T>(check: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof stillChecking>((resolve) => {
    timer = setTimeout(() => resolve(stillChecking), authGraceMs);
  });
  try {
    return await Promise.race([check, late]);
  } finally {
    clearTimeout(timer);
  }
}

const authRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "auth",
  beforeLoad: async () => {
    // Social sign-in buttons need the configured providers; they appear when
    // the check answers. A server that answers with an error still leaves
    // the pages usable; one that fails at once could not sign anyone in, so
    // it shows the retry.
    const check = loadSession();
    const quick = await withinGrace(check).catch((error: unknown) => {
      if (error instanceof ServerUnreachableError) throw error;
      return undefined;
    });
    return {
      sessionCheck: check.catch(() => undefined),
      slowSession: quick === stillChecking,
    };
  },
  component: lazyRouteComponent(authModule, "AuthRouteLayout"),
  pendingComponent: LoadingScreen,
  // Past the grace period the form renders: no loading screen in between.
  pendingMs: authGraceMs * 2,
});
// Pages only for people who are signed out: a signed-in person continues to
// the destination they asked for, or the home page. The cached session is
// confirmed with the server first, so an ended session still reaches them.
// A slow check leaves the form on screen and continues them when it answers,
// unless they have moved on.
async function redirectSignedIn({
  location,
  context,
}: {
  location: { pathname: string; searchStr: string };
  context: { sessionCheck: Promise<Session | undefined>; slowSession: boolean };
}) {
  const destination = safeCallbackPath(
    new URLSearchParams(location.searchStr).get("callbackUrl"),
  );
  const continueLater = (check: Promise<Session | undefined>) => {
    void check.then((session) => {
      if (!session?.user) return;
      if (router.state.location.pathname !== location.pathname) return;
      void router.navigate({ href: destination, replace: true });
    });
  };
  if (context.slowSession) return continueLater(context.sessionCheck);
  const cached = await context.sessionCheck;
  if (!cached?.user) return;
  const confirm = loadSession(true).catch(() => undefined);
  const session = await withinGrace(confirm);
  if (session === stillChecking) return continueLater(confirm);
  if (!session?.user) return;
  throw redirect({ href: destination, replace: true });
}

const authPage = (path: string, name: string, signedOutOnly = false) =>
  createRoute({
    getParentRoute: () => authRoute,
    path,
    beforeLoad: signedOutOnly ? redirectSignedIn : undefined,
    component: lazyRouteComponent(authModule, name as "SignInPage"),
  });
const signInRoute = authPage("/sign-in", "SignInPage", true);
const signUpRoute = authPage("/sign-up", "SignUpPage", true);
const forgotPasswordRoute = authPage(
  "/forgot-password",
  "ForgotPasswordPage",
  true,
);
const resetPasswordRoute = authPage("/reset-password", "ResetPasswordPage");
const verifyEmailRoute = authPage("/verify-email", "VerifyEmailPage");
const authErrorRoute = authPage("/auth-error", "AuthErrorPage");
// Choosing a handle starts setting up, so it sits outside the auth card.
const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/welcome",
  beforeLoad: async ({ location }) => {
    const session = await loadSession();
    const next = safeCallbackPath(
      new URLSearchParams(location.searchStr).get("next"),
    );
    if (!session.user)
      throw redirect({
        href: `/sign-in?callbackUrl=${encodeURIComponent(next)}`,
        replace: true,
      });
    if (session.user.handle) throw redirect({ href: next, replace: true });
  },
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/welcome"),
    "WelcomePage",
  ),
  pendingComponent: LoadingScreen,
});

// Signed in, with a handle.
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ location }) => {
    let session = await loadSession();
    // A session read while signed out may be stale after signing in.
    if (!session.user) session = await loadSession(true);
    const target = here(location);
    if (!session.user)
      throw redirect({
        href: `/sign-in?callbackUrl=${encodeURIComponent(target)}`,
        replace: true,
      });
    // Every account, however it signed up, chooses a handle before entering.
    if (!session.user.handle)
      throw redirect({
        href: `/welcome?next=${encodeURIComponent(safeCallbackPath(target))}`,
        replace: true,
      });
  },
  component: lazyRouteComponent(appModule, "AppLayout"),
  errorComponent: WorkspaceError,
  pendingComponent: LoadingScreen,
});
const appIndexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  loader: () => appModule().then((module) => module.loadInvitations()),
  staleTime: 0,
  component: lazyRouteComponent(appModule, "AppIndex"),
});
const accountRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/account",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/account"),
    "AccountRoute",
  ),
  pendingComponent: () => <SettingsSectionSkeleton />,
});
const newOrganizationRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/new-organization",
  component: lazyRouteComponent(onboardingModule, "NewOrganizationPage"),
  pendingComponent: LoadingScreen,
});
const invitationRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/invitation",
  component: lazyRouteComponent(onboardingModule, "InvitationPage"),
  pendingComponent: LoadingScreen,
});
// Instance administration (instance administrators; the API authorizes).
const adminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/admin"),
    "AdminRoute",
  ),
  pendingComponent: () => <SettingsSectionSkeleton />,
});
const adminIndexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/admin"),
    "AdminPage",
  ),
});
const adminSectionRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/$section",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/admin"),
    "AdminPage",
  ),
});

const orgRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/$org",
  component: lazyRouteComponent(organizationModule, "OrganizationLayout"),
  notFoundComponent: lazyRouteComponent(
    organizationModule,
    "OrganizationNotFound",
  ),
  pendingComponent: () => <DocumentSkeleton headerBar />,
});
// Home: what waits on me and what the factory is doing.
const orgIndexRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/",
  component: lazyRouteComponent(
    () => import("@lictory/platform/components/shell/home/home"),
    "HomeRoute",
  ),
  pendingComponent: ListSkeleton,
});
const orgAccountRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/account",
  // Personal settings live outside organization routing.
  component: () => <Redirect href="/account" />,
});
const notificationsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/notifications",
  // Notifications live in the Inbox ("Updates").
  component: lazyRouteComponent(organizationModule, "NotificationsRedirect"),
});
const inboxRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/inbox",
  component: lazyRouteComponent(
    () => import("@lictory/platform/components/workspace/inbox-page"),
    "Inbox",
  ),
  pendingComponent: ListSkeleton,
});
const searchRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/search",
  staticData: { part: "work" },
  component: lazyRouteComponent(
    () => import("@lictory/platform/components/workspace/search-results"),
    "SearchResults",
  ),
  pendingComponent: ListSkeleton,
});
const inboxSettingsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/inbox/settings",
  component: lazyRouteComponent(
    () => import("@lictory/platform/components/notifications/settings"),
    "NotificationSettings",
  ),
  pendingComponent: () => <DocumentSkeleton headerBar />,
});
// The conversation lives in the layout so a streaming answer and the composer
// survive moving from a new chat to its own URL.
const intelligenceRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/intelligence",
  staticData: { part: "work" },
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/intelligence"),
    "IntelligenceLayout",
  ),
  pendingComponent: () => <DocumentSkeleton headerBar />,
});
const intelligenceIndexRoute = createRoute({
  getParentRoute: () => intelligenceRoute,
  path: "/",
  component: () => null,
});
const intelligenceChatRoute = createRoute({
  getParentRoute: () => intelligenceRoute,
  path: "/$chat",
  component: () => null,
});
const itemRedirectRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/items/$id",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/items"),
    "ItemRedirectRoute",
  ),
});
const orgSettingsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/settings",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/settings"),
    "OrganizationSettingsRoute",
  ),
  pendingComponent: SettingsSectionSkeleton,
});
const orgSettingsIndexRoute = createRoute({
  getParentRoute: () => orgSettingsRoute,
  path: "/",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/settings"),
    "OrganizationSettingsPage",
  ),
});
const orgSettingsSectionRoute = createRoute({
  getParentRoute: () => orgSettingsRoute,
  path: "/$section",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/settings"),
    "OrganizationSettingsPage",
  ),
  pendingComponent: SettingsSectionSkeleton,
});

// Lictory Spaces. Static segments rank above `$project`, so these addresses
// never resolve as a project key.
const spacesRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/spaces",
  staticData: { part: "work" },
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/spaces"),
    "SpacesRoute",
  ),
  pendingComponent: ListSkeleton,
});
const spaceRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/spaces/$space",
  staticData: { part: "work" },
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/spaces"),
    "SpaceRoute",
  ),
  pendingComponent: () => <DocumentSkeleton />,
});
const spaceHomeRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/spaces"),
    "SpaceHomeRoute",
  ),
});
const spacePageRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/pages/$page",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/spaces"),
    "SpacePageRoute",
  ),
  pendingComponent: () => <DocumentSkeleton />,
});
const spacePageHistoryRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/pages/$page/history",
  component: lazyRouteComponent(
    () => import("@lictory/platform/components/spaces/history/workspace"),
    "PageHistoryWorkspace",
  ),
});
const spacePullRequestsRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/pull-requests",
  component: lazyRouteComponent(
    () => import("@lictory/platform/components/spaces/history/workspace"),
    "SpacePullRequests",
  ),
});
const spaceSettingsRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/settings",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/spaces"),
    "SpaceSettingsRoute",
  ),
  pendingComponent: SettingsSectionSkeleton,
});

// Agents, machines and agent sessions. Static segments rank above
// `$project` (FACTORY is a reserved project key).
const factoryRoute = (path: string, name: string) =>
  createRoute({
    getParentRoute: () => orgRoute,
    path,
    staticData: { part: "factory" },
    component: lazyRouteComponent(
      () => import("@lictory/platform/routes/factory"),
      name as "FactoryRoute",
    ),
    pendingComponent: ListSkeleton,
  });
const factoryRoutes = [
  factoryRoute("/factory", "FactoryRoute"),
  factoryRoute("/factory/agents", "FactoryAgentsRoute"),
  factoryRoute("/factory/agents/$agent", "FactoryAgentRoute"),
  factoryRoute("/factory/machines", "FactoryMachinesRoute"),
  factoryRoute("/factory/runners", "FactoryRunnersRoute"),
  factoryRoute("/factory/sessions", "FactorySessionsRoute"),
  factoryRoute("/factory/sessions/$session", "FactorySessionRoute"),
];
// Lictory Channels. Static segments rank above `$project` ("CHANNELS" is a
// reserved project key).
const channelsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/channels",
  staticData: { part: "work" },
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/channels"),
    "ChannelsRoute",
  ),
  pendingComponent: ListSkeleton,
});
const channelRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/channels/$channel",
  staticData: { part: "work" },
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/channels"),
    "ChannelRoute",
  ),
  pendingComponent: ListSkeleton,
});
// The design gallery: the shared building blocks in light and dark, not
// linked from the navigation. "design-system" is longer than any project key
// (2-10 letters or digits), so it never shadows a project.
const designGalleryRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/design-system",
  component: lazyRouteComponent(
    () => import("@lictory/platform/components/shell/gallery"),
    "DesignGallery",
  ),
  pendingComponent: ListSkeleton,
});
// The Code module: pull requests, issues and repositories of the connected
// code hosts. A static segment, so it never resolves as a project key.
const codeRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/code",
  staticData: { part: "factory" },
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/code"),
    "CodeRoute",
  ),
  pendingComponent: ListSkeleton,
});
const codePullRequestRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/code/pull-requests/$pr",
  staticData: { part: "factory" },
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/code"),
    "CodePullRequestRoute",
  ),
  pendingComponent: () => <DocumentSkeleton />,
});

// What models and coding plans were used. Also a static segment.
const usageRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/usage",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/usage"),
    "UsageRoute",
  ),
  pendingComponent: ListSkeleton,
});

const projectRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/$project",
  component: lazyRouteComponent(projectModule, "ProjectLayout"),
  pendingComponent: ListSkeleton,
});
const projectIndexRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "/",
  component: lazyRouteComponent(organizationModule, "ProjectIndexRedirect"),
});
// Every item type shares one address. The list lives in the layout; the
// index shows the catalog, `$id` the item beside its originating queue.
const itemsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "/items",
  component: lazyRouteComponent(projectModule, "ItemsLayout"),
  pendingComponent: ListSkeleton,
});
const itemsIndexRoute = createRoute({
  getParentRoute: () => itemsRoute,
  path: "/",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/items"),
    "AllItemsRoute",
  ),
  pendingComponent: ListSkeleton,
});
const itemRoute = createRoute({
  getParentRoute: () => itemsRoute,
  path: "/$id",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/item"),
    "ItemRoute",
  ),
  pendingComponent: ItemSkeleton,
});
// Earlier addresses (/epics, /stories) stay valid for existing links.
const legacyItemRoutes = (["epics", "stories"] as const).map((kind) => {
  const list = createRoute({
    getParentRoute: () => projectRoute,
    path: `/${kind}`,
    component: Outlet,
  });
  const index = createRoute({
    getParentRoute: () => list,
    path: "/",
    component: lazyRouteComponent(
      () => import("@lictory/platform/routes/items"),
      "LegacyItemsRoute",
    ),
  });
  const item = createRoute({
    getParentRoute: () => list,
    path: "/$id",
    component: lazyRouteComponent(
      () => import("@lictory/platform/routes/items"),
      "LegacyItemsRoute",
    ),
  });
  return list.addChildren([index, item]);
});
const projectPage = (
  path: string,
  load: () => Promise<Record<string, unknown>>,
  name: string,
  pending = () => <DocumentSkeleton />,
  part?: Part,
) =>
  createRoute({
    getParentRoute: () => projectRoute,
    path,
    staticData: { part },
    component: lazyRouteComponent(
      load as () => Promise<Record<string, () => null>>,
      name,
    ),
    pendingComponent: pending,
  });
const boardRoute = projectPage(
  "/board",
  () => import("@lictory/platform/components/delivery/board"),
  "Board",
);
const backlogRoute = projectPage(
  "/backlog",
  () => import("@lictory/platform/components/delivery/backlog"),
  "Backlog",
  undefined,
  "work",
);
// The agent queue (docs/internals/claims.md).
const factoryQueueRoute = projectPage(
  "/queue",
  () => import("@lictory/platform/components/claims/factory-queue"),
  "FactoryQueue",
  ListSkeleton,
  "factory",
);
const proposalsRoute = projectPage(
  "/proposals",
  () => import("@lictory/platform/routes/items"),
  "ProposalsRoute",
  ListSkeleton,
  "work",
);
const refinementRoute = projectPage(
  "/refinement",
  () => import("@lictory/platform/routes/items"),
  "RefinementRoute",
  ListSkeleton,
  "work",
);
const reviewsRoute = projectPage(
  "/reviews",
  () => import("@lictory/platform/routes/items"),
  "ReviewsRoute",
  ListSkeleton,
  "work",
);
const iterationRoute = projectPage(
  "/iterations/$iteration",
  () => import("@lictory/platform/components/delivery/iteration-report"),
  "IterationReportPage",
  undefined,
  "work",
);
const teamRoute = projectPage(
  "/teams/$team",
  () => import("@lictory/platform/components/delivery/team-backlog"),
  "TeamBacklog",
  undefined,
  "work",
);
const viewRoute = projectPage(
  "/views/$view",
  () => import("@lictory/platform/routes/items"),
  "SavedViewRoute",
  ListSkeleton,
  "work",
);
const projectSettingsRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "/settings",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/settings"),
    "ProjectSettingsRoute",
  ),
  pendingComponent: SettingsSectionSkeleton,
});
const projectSettingsIndexRoute = createRoute({
  getParentRoute: () => projectSettingsRoute,
  path: "/",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/settings"),
    "ProjectSettingsPage",
  ),
});
const projectSettingsSectionRoute = createRoute({
  getParentRoute: () => projectSettingsRoute,
  path: "/$section",
  component: lazyRouteComponent(
    () => import("@lictory/platform/routes/settings"),
    "ProjectSettingsPage",
  ),
  pendingComponent: SettingsSectionSkeleton,
});
const unknownProjectRoute = createRoute({
  getParentRoute: () => projectRoute,
  path: "/$",
  component: lazyRouteComponent(organizationModule, "UnknownProjectRoute"),
});

const routeTree = rootRoute.addChildren([
  legacyAppRoute,
  authRoute.addChildren([
    signInRoute,
    signUpRoute,
    forgotPasswordRoute,
    resetPasswordRoute,
    verifyEmailRoute,
    authErrorRoute,
    welcomeRoute,
  ]),
  appRoute.addChildren([
    appIndexRoute,
    accountRoute,
    newOrganizationRoute,
    invitationRoute,
    adminRoute.addChildren([adminIndexRoute, adminSectionRoute]),
    orgRoute.addChildren([
      orgIndexRoute,
      orgAccountRoute,
      notificationsRoute,
      inboxRoute,
      searchRoute,
      inboxSettingsRoute,
      intelligenceRoute.addChildren([
        intelligenceIndexRoute,
        intelligenceChatRoute,
      ]),
      itemRedirectRoute,
      orgSettingsRoute.addChildren([
        orgSettingsIndexRoute,
        orgSettingsSectionRoute,
      ]),
      spacesRoute,
      spaceRoute.addChildren([
        spaceHomeRoute,
        spacePageRoute,
        spacePageHistoryRoute,
        spacePullRequestsRoute,
        spaceSettingsRoute,
      ]),
      ...factoryRoutes,
      channelsRoute,
      channelRoute,
      codeRoute,
      codePullRequestRoute,
      usageRoute,
      designGalleryRoute,
      projectRoute.addChildren([
        projectIndexRoute,
        itemsRoute.addChildren([itemsIndexRoute, itemRoute]),
        ...legacyItemRoutes,
        boardRoute,
        backlogRoute,
        factoryQueueRoute,
        proposalsRoute,
        refinementRoute,
        reviewsRoute,
        iterationRoute,
        teamRoute,
        viewRoute,
        projectSettingsRoute.addChildren([
          projectSettingsIndexRoute,
          projectSettingsSectionRoute,
        ]),
        unknownProjectRoute,
      ]),
    ]),
  ]),
]);

// Query strings stay exactly as written (filters, sort, ?item, ?team): every
// value is a plain string, as in the address bar.
function parseSearch(search: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(search));
}
function stringifySearch(search: Record<string, unknown>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search))
    if (value !== undefined && value !== null)
      params.set(
        key,
        typeof value === "string" ? value : JSON.stringify(value),
      );
  const query = params.toString();
  return query ? `?${query}` : "";
}

export const router = createRouter({
  routeTree,
  parseSearch,
  stringifySearch,
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
  // Like the previous loading states: skeletons appear quickly but never
  // flash for an instant chunk load.
  defaultPendingMs: 150,
  defaultPendingMinMs: 300,
  defaultErrorComponent: WorkspaceError,
  defaultNotFoundComponent: WorkspaceNotFound,
  scrollRestoration: true,
  scrollToTopSelectors: ["#main"],
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
  interface StaticDataRouteOption {
    // The part of Lictory a page belongs to; without it the page is
    // everyone's (docs/internals/parts.md).
    part?: Part;
  }
}
