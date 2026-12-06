import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type {
  AnyCapability,
  CapabilityContext,
} from "@lictory/core/capabilities/core";
import { toCapabilityError } from "@lictory/core/capabilities/errors";
import { invoke, listCapabilities } from "@lictory/core/capabilities/registry";

// Exposes the capability registry to the embedded Lictory agent as AI SDK
// tools, without MCP. The agent acts for the signed-in person (surface
// `agent`), so it can never do more than that person can in the browser.
// Decisions and destructive commands need the person's approval before they
// run (`needsApproval`); failures are returned to the model as data so it can
// explain or correct them.
export function agentTools(
  ctx: CapabilityContext,
  options: { organizationId: string; only?: (name: string) => boolean },
): ToolSet {
  if (ctx.principal.surface !== "agent")
    throw new Error("Agent tools need an `agent` principal.");
  const tools: ToolSet = {};
  for (const capability of listCapabilities("agent")) {
    if (capability.name === "listOrganizations") continue;
    if (options.only && !options.only(capability.name)) continue;
    if (ctx.principal.access === "read" && capability.kind !== "query")
      continue;
    const scoped =
      capability.input instanceof z.ZodObject &&
      "organizationId" in capability.input.shape;
    tools[capability.name] = tool({
      description: capability.description,
      // The authenticated conversation owns the organization. Omit it from
      // model inputs and overwrite any old transcript/client value on execution.
      inputSchema: boundInput(capability, {
        organizationId: options.organizationId,
      }),
      needsApproval:
        capability.kind === "command" &&
        (capability.decision === true || capability.destructive === true),
      execute: async (input: unknown) => {
        try {
          return {
            ok: true,
            result: await invoke(
              ctx,
              capability.name,
              scoped
                ? {
                    ...(input as object),
                    organizationId: options.organizationId,
                  }
                : input,
            ),
          };
        } catch (error) {
          return { ok: false, error: toCapabilityError(error).toJSON() };
        }
      },
    });
  }
  return tools;
}

// A capability's input as a model sees it when the server supplies some
// fields: the organization the caller is bound to, and (for hosted agent
// sessions) the retry key it records with each call. The fields are left
// out of the model's schema and validated with the original refinements.
export function boundInput(
  capability: AnyCapability,
  bound: { organizationId: string; mutationId?: boolean },
): z.ZodType {
  if (!(capability.input instanceof z.ZodObject)) return capability.input;
  const shape = capability.input.shape as Record<string, z.ZodType>;
  const omitted = [
    ...("organizationId" in shape ? ["organizationId"] : []),
    ...(bound.mutationId && "mutationId" in shape ? ["mutationId"] : []),
  ];
  if (!omitted.length) return capability.input;
  return z
    .object(shape)
    .omit(
      Object.fromEntries(omitted.map((k) => [k, true])) as Record<
        string,
        true
      > as never,
    )
    .superRefine((input, ctx) => {
      // Rebuild the exposed shape because Zod cannot omit fields from
      // refined objects; validate with the original refinements.
      const result = capability.input.safeParse({
        ...input,
        ...("organizationId" in shape
          ? { organizationId: bound.organizationId }
          : {}),
        ...(omitted.includes("mutationId")
          ? { mutationId: crypto.randomUUID() }
          : {}),
      });
      if (!result.success)
        for (const issue of result.error.issues) ctx.addIssue({ ...issue });
    });
}
