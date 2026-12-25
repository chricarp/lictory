import { z } from "zod";
import {
  defineCapability,
  id,
  organizationId,
  webOnly,
} from "@lictory/core/capabilities/core";
import {
  installation,
  person,
  sessionWorkspace,
  ticket,
  keepOpen,
} from "@lictory/core/factory/workspaces/access";
import { startSignIn } from "@lictory/core/factory/workspaces/sign-in";

const session = z.object({ organizationId, sessionId: id });
const browser = {
  surfaces: webOnly,
  humanOnly: { reason: "credentials", where: "Activity → Workspace" },
} as const;

export const liveWorkspaceCapabilities = [
  defineCapability({
    ...browser,
    name: "sessionWorkspace",
    title: "Check workspace access",
    description:
      "Whether the installation has a workspace domain and this session’s live workspace can open.",
    kind: "query",
    input: session,
    run: ({ db, principal }, input) =>
      sessionWorkspace(installation(db), {
        ...person(principal, input.organizationId),
        sessionId: input.sessionId,
      }),
  }),
  defineCapability({
    ...browser,
    name: "openSessionWorkspace",
    title: "Open workspace",
    description:
      "Get a one-use address for this session’s files, terminal and changes.",
    kind: "command",
    input: session,
    run: ({ db, principal }, input) =>
      ticket(installation(db), {
        ...person(principal, input.organizationId),
        sessionId: input.sessionId,
      }),
  }),
  defineCapability({
    ...browser,
    name: "keepSessionWorkspaceOpen",
    title: "Keep workspace open",
    description:
      "Keep the workspace for an hour after the agent finishes, or save and close it when the agent finishes.",
    kind: "command",
    input: session.extend({ open: z.boolean() }),
    run: ({ db, principal }, input) =>
      keepOpen(
        installation(db),
        {
          ...person(principal, input.organizationId),
          sessionId: input.sessionId,
        },
        input.open,
      ),
  }),
  defineCapability({
    name: "startModelSignIn",
    title: "Sign in on a machine",
    description:
      "Open the coding tool’s sign-in terminal for this plan on one machine.",
    kind: "command",
    surfaces: webOnly,
    humanOnly: {
      reason: "credentials",
      where: "Organization settings → Models",
    },
    input: z.object({ organizationId, connectionId: id, runnerId: id }),
    run: ({ db, principal }, input) =>
      startSignIn(installation(db), {
        ...input,
        ...person(principal, input.organizationId),
      }),
  }),
];
