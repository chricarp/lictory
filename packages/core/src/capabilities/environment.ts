import { z } from "zod";
import {
  defineCapability,
  id,
  organizationId,
  webOnly,
  type AnyCapability,
  type CapabilityContext,
} from "@lictory/core/capabilities/core";
import {
  deleteProjectSecret,
  environmentInput,
  getProjectEnvironment,
  putProjectSecret,
  updateProjectEnvironment,
} from "@lictory/core/factory/environment";
import { projectSecretInput } from "@lictory/machine-protocol/environment";

// What agents find around a project's repository when they work on a machine
// (docs/internals/factory.md#project-environments). All of it stays with
// people: whoever changes what setup runs reaches the secrets setup gets.

const humanOnly = {
  reason: "credentials" as const,
  where: "Project settings → Agent environment",
};
const actor = (ctx: CapabilityContext) => ({
  userId: ctx.principal.userId,
  agent: ctx.principal.agent ?? null,
});
const place = {
  organizationId,
  projectId: id,
  repositoryId: id
    .optional()
    .describe(
      "One of the project's linked repositories (see getProjectEnvironment). Left out: its default one.",
    ),
};
const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .describe("Capitals, digits and underscores, such as NPM_TOKEN.");

const getEnvironment = defineCapability({
  name: "getProjectEnvironment",
  title: "Get a project's environment for agents",
  description:
    "Project administrators: the setup command, image, services, variables, MCP servers, skills, allowed hosts and secret names agents get for one of the project's repositories. Secret values are never returned.",
  kind: "query",
  surfaces: webOnly,
  humanOnly,
  input: z.object(place),
  run: (ctx, input) => getProjectEnvironment(ctx.db, actor(ctx), input),
});

const updateEnvironment = defineCapability({
  name: "updateProjectEnvironment",
  title: "Change a project's environment for agents",
  description:
    "Project administrators: change what agents find around one of the project's repositories. What is left out stays as it is. Sessions that already run keep what they began with.",
  kind: "command",
  surfaces: webOnly,
  humanOnly,
  idempotent: true,
  input: z.object({ ...place, ...environmentInput.shape }),
  run: (ctx, input) => updateProjectEnvironment(ctx.db, actor(ctx), input),
});

const putSecret = defineCapability({
  name: "putProjectSecret",
  title: "Set a project's secret",
  description:
    "Project administrators: add a secret or replace its value. With `setup` only the setup command gets it, with `agent` the agent and all it runs can read it, too. Without a value the stored one stays.",
  kind: "command",
  surfaces: webOnly,
  humanOnly,
  input: z.object({ ...place, name, ...projectSecretInput.shape }),
  run: (ctx, input) => putProjectSecret(ctx.db, actor(ctx), input),
});

const deleteSecret = defineCapability({
  name: "deleteProjectSecret",
  title: "Delete a project's secret",
  description:
    "Project administrators: delete a secret. Sessions that begin from now on do not get it.",
  kind: "command",
  surfaces: webOnly,
  humanOnly,
  input: z.object({ ...place, name }),
  run: (ctx, input) => deleteProjectSecret(ctx.db, actor(ctx), input),
});

export const environmentCapabilities = [
  getEnvironment,
  updateEnvironment,
  putSecret,
  deleteSecret,
] as AnyCapability[];
