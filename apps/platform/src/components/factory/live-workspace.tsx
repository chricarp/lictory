import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { SessionEntity } from "@lictory/core/factory/entities";
import { Button, buttonClass } from "@lictory/ui/button";
import { desktop } from "@lictory/platform/lib/desktop";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { errorText, tr, trServer } from "@lictory/core/i18n/text";

type Access = {
  available: boolean;
  reason: string | null;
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
        if (live)
          setResult({
            key,
            access: {
              ...access,
              reason: access.reason && trServer(access.reason),
            },
          });
      },
      () => {
        if (live)
          setResult({
            key,
            access: {
              available: false,
              reason: tr(
                "Could not check workspace access. Reopen the task to try again.",
              ),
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
  const sessionId = session.id;
  const url = `/_workspace/${sessionId}/`;
  const [error, setError] = useState<string>();
  const [keep, setKeep] = useState(access.keepOpen);
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    setError(undefined);
    try {
      const next = await callCapability<{ keepOpen: boolean }>(
        "keepSessionWorkspaceOpen",
        { organizationId: organization.id, sessionId, open: !keep },
      );
      setKeep(next.keepOpen);
    } catch (e) {
      setError(errorText(e, tr("The request failed. Try again.")));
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
          {keep
            ? tr("Close when the agent finishes")
            : tr("Keep open for an hour")}
        </Button>
        <a
          href={url}
          target="_blank"
          rel="noopener"
          className={buttonClass({ size: "sm", variant: "ghost" })}
        >
          <ExternalLink className="size-3.5" aria-hidden />
          {/* The desktop app has no tabs: Back returns to the item. */}
          {desktop() ? tr("Open full size") : tr("Open in its own tab")}
        </a>
      </div>
      {error && (
        <p role="alert" className="p-4 text-[13px] text-destructive">
          {error}
        </p>
      )}
      <iframe
        title={tr("Live workspace")}
        sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox"
        allow="clipboard-read; clipboard-write"
        className="min-h-0 w-full flex-1 border-0"
        src={url}
      />
    </>
  );
}
