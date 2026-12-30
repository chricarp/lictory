import { useEffect } from "react";
import {
  CircleAlert,
  CloudOff,
  HardDrive,
  RotateCcw,
  Search,
  ShieldOff,
} from "lucide-react";
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";

import { Logo } from "@lictory/ui/logo";
import { Button } from "@lictory/ui/button";
import { StatusPage } from "@lictory/ui/status-page";
import { DotArt } from "@lictory/ui/dot-art";
import { palette } from "@lictory/core/branding/palette";
import { trackRenderFailure } from "@lictory/core/lib/analytics/client";
import { Link } from "@lictory/platform/lib/navigation";
import {
  ServerUnreachableError,
  SessionCheckError,
} from "@lictory/platform/lib/session";
import { PageTitle } from "@lictory/platform/routes/title";
import { tr, errorText } from "@lictory/core/i18n/text";

function describeWorkspaceError(error: unknown) {
  const message = errorText(error, "");

  if (error instanceof ServerUnreachableError)
    return {
      icon: CloudOff,
      tone: "warning" as const,
      title: tr("Couldn’t reach the server"),
      body: tr("Check your connection and retry."),
      retry: tr("Retry"),
    };

  if (/access is unavailable|organization access/i.test(message))
    return {
      icon: ShieldOff,
      tone: "danger" as const,
      title: tr("Access is unavailable"),
      body: tr("Sign in again or open a workspace you still belong to."),
    };

  if (/indexeddb|browser storage|local persistence/i.test(message))
    return {
      icon: HardDrive,
      tone: "warning" as const,
      title: tr("This browser cannot save work"),
      body: tr("Enable IndexedDB, or try a different browser."),
    };

  if (
    /failed to fetch|dynamically imported module|network|connection interrupted/i.test(
      message,
    )
  )
    return {
      icon: CloudOff,
      tone: "warning" as const,
      title: tr("The workspace could not be opened"),
      body: tr("Check your connection and try again."),
    };

  if (error instanceof SessionCheckError)
    return {
      icon: RotateCcw,
      tone: "warning" as const,
      title: tr("The workspace could not be opened"),
      body: message,
    };

  return {
    icon: CircleAlert,
    tone: "danger" as const,
    title: tr("The workspace could not be opened"),
    body: tr("An unexpected error interrupted this page. Try again."),
    detail: import.meta.env.DEV && message ? message : undefined,
  };
}

export function WorkspaceError({ error, reset }: ErrorComponentProps) {
  const described = describeWorkspaceError(error);
  const router = useRouter();
  useEffect(() => {
    trackRenderFailure(undefined);
  }, [error]);
  return (
    <StatusPage
      illustration="recovery"
      brand={<Logo href="/" />}
      icon={described.icon}
      tone={described.tone}
      title={described.title}
      detail={"detail" in described ? described.detail : undefined}
      actions={
        <>
          <Button
            size="lg"
            onClick={() => {
              // Route checks (the session, loaders) run again before the
              // page renders again; resetting alone would rethrow their error.
              void router.invalidate().finally(reset);
            }}
          >
            {"retry" in described ? described.retry : tr("Try again")}
          </Button>
          <Button size="lg" variant="secondary" render={<Link href="/" />}>
            {tr("Go to your workspace")}
          </Button>
        </>
      }
    >
      {described.body}
    </StatusPage>
  );
}

export function WorkspaceNotFound() {
  return (
    <>
      <PageTitle title={tr("Not found")} />
      <StatusPage
        illustration="search"
        brand={<Logo href="/" />}
        icon={Search}
        title={tr("This workspace was not found")}
        actions={
          <Button size="lg" render={<Link href="/" />}>
            {tr("Go to your workspace")}
          </Button>
        }
      >
        {tr("You may not have access, or the address is misspelled.")}
      </StatusPage>
    </>
  );
}

// Last resort when the application shell itself failed: no theme, no layout.
export function RootError({ error, reset }: ErrorComponentProps) {
  useEffect(() => {
    trackRenderFailure(undefined);
  }, [error]);
  return (
    <>
      <style>{`
        .recovery-page { color-scheme: light dark; background: light-dark(${palette.light.ground}, ${palette.dark.ground}); color: light-dark(${palette.light.text}, ${palette.dark.text}); min-height: 100dvh; display: grid; place-items: center; font-family: system-ui, sans-serif; }
        .recovery-content { max-width: 400px; padding: 48px 24px; text-align: center; }
        .dot-art { display: block; width: 208px; height: 120px; margin: 0 auto; background: light-dark(${palette.light.primary}, ${palette.dark.text}); mask: var(--dots) center / contain no-repeat; }
        .recovery-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; margin-top: 24px; }
        .recovery-actions button, .recovery-actions a { font: inherit; padding: 10px 16px; border-radius: 8px; border: 1px solid light-dark(${palette.light.line}, ${palette.dark.line}); color: inherit; background: transparent; cursor: pointer; text-decoration: none; }
        .recovery-actions button { background: light-dark(${palette.light.primary}, ${palette.dark.primary}); color: ${palette.light.onPrimary}; border-color: transparent; }
        @media (prefers-color-scheme: dark) { .dot-art { mask-image: var(--dots-dark); } }
      `}</style>
      <main className="recovery-page">
        <div className="recovery-content">
          <DotArt kind="recovery" />
          <h1 style={{ fontSize: 24 }}>
            {tr("Lictory could not open this page")}
          </h1>
          <p style={{ fontSize: 14, lineHeight: 1.7 }}>
            {tr("An unexpected error interrupted the page.")}
          </p>
          <div className="recovery-actions">
            <button onClick={reset}>{tr("Try again")}</button>
            <a href="/">{tr("Open workspace")}</a>
          </div>
        </div>
      </main>
    </>
  );
}
