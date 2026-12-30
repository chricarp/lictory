import { CloudAlert, CloudOff } from "lucide-react";

import { Button } from "@lictory/ui/button";
import { MissingState } from "@lictory/ui/status-page";
import {
  useWorkspace,
  type View,
} from "@lictory/platform/components/workspace/provider";
import { reauthenticate } from "@lictory/platform/components/workspace/connection-notice";
import { tr, trServer } from "@lictory/core/i18n/text";

export function isSyncBlocked(
  status: View["status"],
): status is "failed" | "offline" {
  return status === "failed" || status === "offline";
}

export function SyncIssue({
  status,
  error,
}: {
  status: Extract<View["status"], "failed" | "offline">;
  error?: string;
}) {
  const { view, connection, reconnect } = useWorkspace();
  const offline = status === "offline";
  const needsAuth = connection === "needs-auth";
  const problem = error ?? view.error;
  return (
    <MissingState
      illustration="recovery"
      icon={offline ? CloudOff : CloudAlert}
      tone={offline ? "warning" : "danger"}
      title={
        offline
          ? tr("You are offline")
          : tr("The workspace could not be synced")
      }
      action={
        needsAuth ? (
          <Button onClick={() => void reauthenticate()}>
            {tr("Sign in again")}
          </Button>
        ) : (
          <>
            <Button onClick={reconnect}>{tr("Try again")}</Button>
            <Button variant="ghost" onClick={() => window.location.reload()}>
              {tr("Reload page")}
            </Button>
          </>
        )
      }
    >
      {problem
        ? trServer(problem)
        : needsAuth
          ? tr(
              "Your session expired or your access changed. Sign in again to continue.",
            )
          : offline
            ? tr("The workspace opens when the connection is back.")
            : tr("Check your connection and try again.")}
    </MissingState>
  );
}
