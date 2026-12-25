import { z } from "zod";
import {
  defineCapability,
  webOnly,
  organizationId,
  id,
} from "@lictory/core/capabilities/core";
import {
  createSampleProject,
  startSampleTask,
  removeSampleProject,
} from "@lictory/core/factory/sample";
import { codingTool } from "@lictory/machine-protocol/profiles";
const where = "Home → Daylight";
export const sampleCapabilities = [
  defineCapability({
    name: "createSampleProject",
    title: "Try a sample project",
    description:
      "Create Daylight and three tasks. Nothing starts until you choose a task.",
    kind: "command",
    surfaces: webOnly,
    humanOnly: { reason: "administration", where },
    input: z.object({ organizationId }),
    run: (ctx, input) =>
      createSampleProject(ctx.db, ctx.principal.userId, input.organizationId),
  }),
  defineCapability({
    name: "startSampleTask",
    title: "Start a sample task",
    description:
      "Run one of Daylight’s tasks on a machine using the selected model.",
    kind: "command",
    surfaces: webOnly,
    humanOnly: { reason: "autonomy", where },
    input: z.object({
      organizationId,
      workItemId: id,
      agentId: id.optional(),
      model: z
        .object({
          connectionId: id,
          id: z.string().min(1).max(200).nullable(),
          codingTool,
        })
        .optional(),
    }),
    run: (ctx, input) => startSampleTask(ctx.db, ctx.principal.userId, input),
  }),
  defineCapability({
    name: "removeSampleProject",
    title: "Remove the sample project",
    description:
      "Delete Daylight’s code, tasks and sessions. Audit and usage records stay.",
    kind: "command",
    surfaces: webOnly,
    humanOnly: { reason: "deletion", where },
    input: z.object({ organizationId, projectId: id }),
    run: (ctx, input) =>
      removeSampleProject(
        ctx.db,
        ctx.principal.userId,
        input.organizationId,
        input.projectId,
      ),
  }),
];
