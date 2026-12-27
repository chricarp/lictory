import { useMemo } from "react";
import { useStableValue } from "@lictory/platform/data/rows";
import { useQuery } from "@rocicorp/zero/react";
import { allParts } from "@lictory/core/contracts/parts";
import type { Directory } from "@lictory/core/contracts/protocol";
import type { OrganizationProfile } from "@lictory/core/contracts/projection";
import { queries } from "@lictory/zero/queries";

type Organization = Directory["organizations"][number];

// The organizations I belong to, from my synchronized membership rows. A row
// disappears from this subscription as soon as the membership is removed.
export function useMemberships() {
  const [rows, result] = useQuery(queries.memberships());
  const organizations = useStableValue(
    useMemo(
      () =>
        rows
          .flatMap((member): Organization[] => {
            const profile = member.organization.find(
              (r) => r.type === "organizationProfile",
            )?.data as OrganizationProfile | undefined;
            return profile
              ? [
                  {
                    id: member.organizationId,
                    name: profile.name,
                    slug: profile.slug,
                    role: member.role,
                    logos: {
                      icon: null,
                      ...(profile.logos ?? { mark: null, full: null }),
                    },
                    brandColor: profile.brandColor ?? null,
                    parts: profile.parts ?? allParts,
                    deletion: profile.deletion ?? null,
                  },
                ]
              : [];
          })
          .sort(
            (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
          ),
      [rows],
    ),
  );
  return {
    organizations,
    complete: result.type === "complete",
    error: result.type === "error" ? result.error.message : undefined,
  };
}
