import { Link } from "@lictory/platform/lib/navigation";
import { useRouter, useSearchParams } from "@lictory/platform/lib/navigation";
import { useEffect } from "react";
import { FileSearch } from "lucide-react";
import { Button } from "@lictory/ui/button";
import { MissingState } from "@lictory/ui/status-page";
import { paths } from "@lictory/core/lib/paths";
import { identifier, parseIdentifier } from "@lictory/core/lib/work-items";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  SyncIssue,
  isSyncBlocked,
} from "@lictory/platform/components/workspace/sync-issue";
import { tr } from "@lictory/core/i18n/text";

export function ItemRedirect({ identifier: raw }: { identifier: string }) {
  const { items, projects, organization, view } = useWorkspace();
  const router = useRouter();
  const searchParams = useSearchParams();
  const parsed = parseIdentifier(raw);
  const project = parsed
    ? projects.find((p) => p.key === parsed.key)
    : undefined;
  const item = parsed
    ? items.find(
        (i) => i.projectId === project?.id && i.number === parsed.number,
      )
    : items.find((i) => i.id === raw);
  const target = item
    ? paths.item(
        organization.slug,
        projects.find((p) => p.id === item.projectId)?.key ?? "",
        identifier(
          projects.find((p) => p.id === item.projectId),
          item.number,
        ),
        searchParams,
      )
    : undefined;
  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);
  if (target || view.status === "hydrating")
    return (
      <div className="p-8 text-sm text-muted-foreground" role="status">
        {tr("Opening {name}…", { name: raw })}
      </div>
    );
  if (isSyncBlocked(view.status))
    return <SyncIssue status={view.status} error={view.error} />;
  return (
    <MissingState
      illustration="search"
      icon={FileSearch}
      title={tr("{name} was not found", { name: raw })}
      action={
        <Button
          variant="secondary"
          render={<Link href={paths.inbox(organization.slug)} />}
        >
          {tr("Go to Inbox")}
        </Button>
      }
    >
      {parsed && !project
        ? tr("No project uses the key {key}.", { key: parsed.key })
        : null}
    </MissingState>
  );
}
