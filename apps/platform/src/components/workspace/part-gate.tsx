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
import { tr, errorText } from "@lictory/core/i18n/text";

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
      <PageHeader title={tr(partNames[part])} />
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
      setError(errorText(e, tr("The change was not saved.")));
    }
  };
  return (
    <MissingState
      illustration="planning"
      headingLevel={2}
      title={tr("{part} is off", { part: tr(partNames[part]) })}
      action={
        isAdmin ? (
          <Button onClick={turnOn}>
            {tr("Turn on {part}", { part: tr(partNames[part]) })}
          </Button>
        ) : (
          <Button
            variant="secondary"
            render={<Link href={paths.org(organization.slug)} />}
          >
            {tr("Go to Home")}
          </Button>
        )
      }
    >
      {isAdmin
        ? tr("{organization} does not use it. Everything in it is kept.", {
            organization: organization.name,
          })
        : tr(
            "{organization} does not use it. An administrator can turn it on.",
            { organization: organization.name },
          )}
      {error && (
        <span role="alert" className="mt-2 block text-destructive">
          {error}
        </span>
      )}
    </MissingState>
  );
}
