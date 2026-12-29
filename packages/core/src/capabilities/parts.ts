import { modelForWork } from "@lictory/core/gateway/models";
import { z } from "zod";
import {
  defineCapability,
  organizationId,
  webOnly,
  type AnyCapability,
} from "@lictory/core/capabilities/core";
import {
  factoryWorkInProgress,
  setOrganizationParts as setParts,
} from "@lictory/core/domain/parts";
import { pauseSessions } from "@lictory/core/factory/stop";

const humanOnly = {
  reason: "membership",
  where: "Organization settings → General",
} as const;

const setOrganizationParts = defineCapability({
  name: "setOrganizationParts",
  title: "Choose what the organization uses",
  description:
    "Administrators: use Work & Spaces, the Factory, or both. Turning a part off hides it for everyone and refuses its operations; nothing is deleted. The Factory cannot be turned off while agents are working.",
  kind: "command",
  surfaces: webOnly,
  humanOnly,
  idempotent: true,
  input: z.object({ organizationId, work: z.boolean(), factory: z.boolean() }),
  async run(ctx, input) {
    const result = await setParts(
      ctx.db,
      ctx.principal.userId,
      input.organizationId,
      { work: input.work, factory: input.factory },
      (tx, ids) =>
        pauseSessions(tx, ctx.principal.userId, input.organizationId, ids),
    );
    if (result.changed)
      ctx.effects.track("organization_parts_changed", {
        organization_id: input.organizationId,
        ...result.parts,
      });
    return {
      ...result,
      needsModel:
        result.parts.work &&
        !(await modelForWork(ctx.db, input.organizationId)),
    };
  },
});

const getFactoryWorkInProgress = defineCapability({
  name: "getFactoryWorkInProgress",
  part: "factory",
  title: "Get the Factory's work in progress",
  description:
    "How many agent sessions are queued, working or waiting, which must end before the Factory is turned off.",
  kind: "query",
  surfaces: webOnly,
  humanOnly,
  input: z.object({ organizationId }),
  run: (ctx, input) =>
    factoryWorkInProgress(ctx.db, ctx.principal.userId, input.organizationId),
});

export const partCapabilities = [
  setOrganizationParts,
  getFactoryWorkInProgress,
] as AnyCapability[];
