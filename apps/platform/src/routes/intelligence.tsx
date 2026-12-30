import { Button } from "@lictory/ui/button";
import { MissingState } from "@lictory/ui/status-page";
import { paths } from "@lictory/core/lib/paths";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { Link } from "@lictory/platform/lib/navigation";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { Outlet } from "@tanstack/react-router";
import { Intelligence } from "@lictory/platform/components/intelligence/chat/intelligence";
import { tr } from "@lictory/core/i18n/text";

// The conversation UI lives in the layout so a streaming answer and the
// composer survive moving from a new chat to its own URL. Child routes only
// name the conversation.
export function IntelligenceLayout() {
  const { directory, organization, isAdmin } = useWorkspace();
  if (!directory.ai.connected)
    return (
      <div className="flex h-full flex-col">
        <PageHeader title={tr("Litto")} />
        <MissingState
          headingLevel={2}
          illustration="planning"
          title={tr("Litto needs a model")}
          action={
            isAdmin ? (
              <Button
                render={
                  <Link href={paths.settings(organization.slug, "models")} />
                }
              >
                {tr("Choose a model")}
              </Button>
            ) : undefined
          }
        >
          {isAdmin
            ? tr("Choose a shared model for Work & Spaces.")
            : tr(
                "Ask an organization administrator to choose a model in Settings.",
              )}
        </MissingState>
      </div>
    );
  return (
    <>
      <Intelligence />
      <Outlet />
    </>
  );
}
