import { CapabilityError } from "@lictory/core/capabilities/core";
import { webPrincipal } from "@lictory/core/capabilities/http";
import { db } from "@lictory/core/db";
import { requireWorkModel } from "@lictory/core/gateway/models";
import { partOffError } from "@lictory/core/domain/errors";
import { directory } from "@lictory/core/domain/service";

// Resolves the signed-in person and checks they belong to the organization
// before any chat is read or written. `requireModel` also refuses while the
// organization has no usable model.
export async function chatOwner(
  request: Request,
  organizationId: unknown,
  options: { requireModel?: boolean } = {},
) {
  if (typeof organizationId !== "string" || !organizationId)
    throw new CapabilityError("validation", "organizationId is required.");
  const { userId } = await webPrincipal(request);
  const roster = await directory(db, userId, organizationId);
  // Litto belongs to Work & Spaces.
  if (roster.parts?.work === false) throw partOffError("work");
  if (options.requireModel) await requireWorkModel(db, organizationId);
  return { owner: { organizationId, userId }, roster };
}
