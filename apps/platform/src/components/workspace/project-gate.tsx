import { LoadingState } from "@lictory/ui/spinner";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  type ReactNode,
} from "react";
import { Link } from "@lictory/platform/lib/navigation";
import { useParams } from "@lictory/platform/lib/navigation";
import { FolderSearch } from "lucide-react";
import { Button } from "@lictory/ui/button";
import { MissingState } from "@lictory/ui/status-page";
import { paths } from "@lictory/core/lib/paths";
import type { Project } from "@lictory/core/lib/work-items";
import { Place } from "@lictory/platform/components/workspace/place";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  SyncIssue,
  isSyncBlocked,
} from "@lictory/platform/components/workspace/sync-issue";
import { tr } from "@lictory/core/i18n/text";

// Only an organization without projects shows it (with its animations).
const Onboarding = lazy(() =>
  import("@lictory/platform/components/workspace/onboarding").then(
    (module) => ({ default: module.Onboarding }),
  ),
);

const ProjectContext = createContext<Project | null>(null);

// Resolves the `[project]` route segment (a project key) against synchronized
// projects. Unknown keys show a calm not-found state instead of a crash.
export function ProjectGate({ children }: { children: ReactNode }) {
  const params = useParams<{ project: string }>();
  const { projects, view, isAdmin, organization } = useWorkspace();
  const key = params.project?.toUpperCase();
  const project = projects.find((p) => p.key === key);
  if (!project) {
    if (view.status === "hydrating")
      return <LoadingState label={tr("Opening workspace")} />;
    if (isSyncBlocked(view.status))
      return <SyncIssue status={view.status} error={view.error} />;
    if (!projects.length)
      return (
        <Suspense fallback={<LoadingState label={tr("Opening workspace")} />}>
          <Onboarding canCreate={isAdmin} />
        </Suspense>
      );
    return (
      <MissingState
        illustration="search"
        icon={FolderSearch}
        title={
          key
            ? tr("Project {key} was not found", { key })
            : tr("Project was not found")
        }
        action={
          <Button
            variant="secondary"
            render={<Link href={paths.org(organization.slug)} />}
          >
            {tr("Go to Home")}
          </Button>
        }
      >
        {tr("It may be archived, or the key is misspelled.")}
      </MissingState>
    );
  }
  return (
    <ProjectContext.Provider value={project}>
      <Place projectId={project.id}>{children}</Place>
    </ProjectContext.Provider>
  );
}

export function useProject() {
  const project = useContext(ProjectContext);
  if (!project) throw new Error("useProject requires a project route.");
  return project;
}
export function useOptionalProject() {
  return useContext(ProjectContext);
}
