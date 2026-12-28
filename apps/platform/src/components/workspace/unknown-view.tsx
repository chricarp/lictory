import { Link } from "@lictory/platform/lib/navigation";
import { Search } from "lucide-react";

import { Button } from "@lictory/ui/button";
import { MissingState } from "@lictory/ui/status-page";
import { paths } from "@lictory/core/lib/paths";
import { useProject } from "@lictory/platform/components/workspace/project-gate";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { tr } from "@lictory/core/i18n/text";

export function UnknownView() {
  const project = useProject();
  const { organization } = useWorkspace();
  return (
    <MissingState
      illustration="search"
      icon={Search}
      title={tr("This view was not found")}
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
