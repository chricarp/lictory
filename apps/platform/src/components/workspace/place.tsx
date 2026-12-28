import { createContext, useContext, useMemo, type ReactNode } from "react";
import { peopleIn } from "@lictory/platform/components/workspace/readers";
import { useWorkspacePeople } from "@lictory/platform/components/workspace/provider";

const PlaceContext = createContext<string | null>(null);

/** The project what is written below belongs to, null for the organization's own. */
export function Place({
  projectId,
  children,
}: {
  projectId: string | null | undefined;
  children: ReactNode;
}) {
  return (
    <PlaceContext.Provider value={projectId ?? null}>
      {children}
    </PlaceContext.Provider>
  );
}

export const usePlace = () => useContext(PlaceContext);

/** The people who read this place (or the project given). */
export function usePlacePeople(projectId?: string | null) {
  const { directory } = useWorkspacePeople();
  const own = usePlace();
  const place = projectId === undefined ? own : projectId;
  return useMemo(() => peopleIn(directory, place), [directory, place]);
}
