import type { OrganizationParts } from "@lictory/core/contracts/parts";
import {
  configurableKinds,
  notificationCategories,
  notificationKinds,
  partOfKind,
} from "@lictory/core/notifications/catalog";

// What an organization with these parts can be told about, for the settings
// and the feed's filter. Iterations are planned on the backlog, which is
// part of Work & Spaces.
export const kindsInUse = (parts: OrganizationParts) =>
  configurableKinds.filter((kind) => {
    const part =
      notificationKinds[kind].category === "iterations"
        ? "work"
        : partOfKind(kind);
    return !part || parts[part];
  });

export function categoriesInUse(parts: OrganizationParts) {
  const kinds = kindsInUse(parts);
  return notificationCategories.filter((category) =>
    kinds.some((kind) => notificationKinds[kind].category === category),
  );
}
