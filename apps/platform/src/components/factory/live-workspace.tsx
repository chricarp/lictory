import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { Button } from "@lictory/ui/button";
import { LoadingState } from "@lictory/ui/spinner";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";

type Access = {
  configured: boolean;
  available: boolean;
  reason: string | null;
  embeddable: boolean;
  keepOpen: boolean;
};

export function useWorkspaceAccess(session?: SessionEntity) {
  const { organization, userId } = useWorkspace();
  const sessionId = session?.id;
  const key = JSON.stringify([
    organization.id,
    userId,
    sessionId,
    session?.generation,
    session?.runnerId,
    session?.parked,
    session?.status,
  ]);
  const [result, setResult] = useState<{ key: string; access: Access }>();
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    void callCapability<Access>("sessionWorkspace", {
      organizationId: organization.id,
      sessionId,
    }).then(
      (access) => {
        if (live) setResult({ key, access });
      },
      () => {
        if (live)
          setResult({
            key,
            access: {
              configured: false,
              available: false,
              reason:
                "Could not check workspace access. Reopen the task to try again.",
              embeddable: false,
              keepOpen: false,
            },
          });
      },
    );
    return () => {
      live = false;
    };
  }, [key, organization.id, sessionId]);
  return key === result?.key ? result.access : undefined;
}

export function LiveWorkspace({
  session,
  access,
}: {
  session: SessionEntity;
  access: Access;
}) {
  const { organization } = useWorkspace();
  const organizationId = organization.id;
  const sessionId = session.id;
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string>();
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string>();
  const [keep, setKeep] = useState(access.keepOpen);
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!access.available || !access.embeddable) return;
    let live = true;
    void callCapability<{ url: string }>("openSessionWorkspace", {
      organizationId,
      sessionId,
    }).then(
      ({ url }) => {
        if (live) setUrl(url);
      },
      (e: Error) => {
        if (live) setError(e.message);
      },
    );
    return () => {
      live = false;
    };
  }, [organizationId, sessionId, access.available, access.embeddable, attempt]);
  useEffect(() => {
    if (!url) return;
    const origin = new URL(url).origin;
    const message = (e: MessageEvent<unknown>) => {
      if (
        e.origin === origin &&
        e.source === frame.current?.contentWindow &&
        e.data === "lictory.workspace.blocked"
      )
        setBlocked(true);
    };
    window.addEventListener("message", message);
    return () => window.removeEventListener("message", message);
  }, [url]);
  async function openTab() {
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      setError("Allow pop-ups for Lictory and try again.");
      return;
    }
    tab.opener = null;
    try {
      const fresh = await callCapability<{ url: string }>(
        "openSessionWorkspace",
        { organizationId, sessionId },
      );
      tab.location.replace(fresh.url);
    } catch (e) {
      tab.close();
      setError((e as Error).message);
    }
  }
  async function toggle() {
    setBusy(true);
    setError(undefined);
    try {
      const next = await callCapability<{ keepOpen: boolean }>(
        "keepSessionWorkspaceOpen",
        { organizationId, sessionId, open: !keep },
      );
      setKeep(next.keepOpen);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!access.available)
    return (
      <p className="p-5 text-[13px] text-muted-foreground">{access.reason}</p>
    );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => void toggle()}
        >
          {keep ? "Close when the agent finishes" : "Keep open for an hour"}
        </Button>
        {access.embeddable && !blocked && (
          <Button size="sm" variant="ghost" onClick={() => void openTab()}>
            <ExternalLink className="size-3.5" aria-hidden />
            Open in its own tab
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="p-4 text-[13px] text-destructive">
          {error}
        </p>
      )}
      {blocked || !access.embeddable ? (
        <div className="grid flex-1 place-content-center justify-items-center gap-3 p-6 text-center">
          <p className="text-[13px] text-muted-foreground">
            Files, terminal and diff open in a tab of their own here.
          </p>
          <Button onClick={() => void openTab()}>
            <ExternalLink className="size-3.5" aria-hidden />
            Open the workspace
          </Button>
        </div>
      ) : url ? (
        <iframe
          title="Live workspace"
          ref={frame}
          sandbox="allow-forms allow-scripts allow-same-origin"
          className="min-h-0 w-full flex-1 border-0"
          src={url}
        />
      ) : error ? (
        <Button
          variant="secondary"
          className="mx-auto"
          onClick={() => {
            setError(undefined);
            retry((n) => n + 1);
          }}
        >
          Try again
        </Button>
      ) : (
        <LoadingState label="Opening the workspace" />
      )}
    </>
  );
}
