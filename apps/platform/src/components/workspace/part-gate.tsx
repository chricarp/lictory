import { useState, type ReactNode } from "react";
import { callCapability } from "@lictory/core/capabilities/client";
import { partNames, type Part } from "@lictory/core/contracts/parts";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { MissingState } from "@lictory/ui/status-page";
import { Link, useRouter } from "@lictory/platform/lib/navigation";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import {
  useParts,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";

// A page of one part of Lictory (docs/internals/parts.md). Nothing links to
// it while that part is off, so only an old address arrives here.
export function PartGate({
  part,
  children,
}: {
  part: Part;
  children: ReactNode;
}) {
  return useParts()[part] ? (
    children
  ) : (
    <div className="flex h-full flex-col">
      <PageHeader title={partNames[part]} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <PartOff part={part} />
      </div>
    </div>
  );
}

// The state itself, for a page that already has its header (settings).
export function PartOff({ part }: { part: Part }) {
  const { organization, isAdmin } = useWorkspace();
  const [error, setError] = useState<string>();
  const router = useRouter();
  const turnOn = async () => {
    setError(undefined);
    try {
      const { needsModel } = await callCapability<{ needsModel: boolean }>(
        "setOrganizationParts",
        {
          organizationId: organization.id,
          ...organization.parts,
          [part]: true,
        },
      );
      if (needsModel && part === "work")
        router.push(paths.settings(organization.slug, "models"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <MissingState
      illustration="planning"
      headingLevel={2}
      title={`${partNames[part]} is off`}
      action={
        isAdmin ? (
          <Button onClick={turnOn}>Turn on {partNames[part]}</Button>
        ) : (
          <Button
            variant="secondary"
            render={<Link href={paths.org(organization.slug)} />}
          >
            Go to Home
          </Button>
        )
      }
    >
      {isAdmin
        ? `${organization.name} does not use it. Everything in it is kept.`
        : `${organization.name} does not use it. An administrator can turn it on.`}
      {error && (
        <span role="alert" className="mt-2 block text-destructive">
          {error}
        </span>
      )}
    </MissingState>
  );
}
