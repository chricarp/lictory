import { z } from "zod";
import {
  projectVisibilities,
  type ProjectVisibility,
} from "@lictory/core/contracts/protocol";
import { organizationPartsSchema } from "@lictory/core/contracts/parts";

// Browser-only setup progress, partitioned by user and organization. Setup
// asks only what a team must decide before its first day (what it uses
// Lictory for, its first project, who joins); planning and readiness start
// from the project defaults and are changed in the project's settings once
// the team has met them.
export const steps = {
  parts: 0,
  project: 1,
  people: 2,
} as const;
// A new project starts with these disciplines (see the domain's
// `defaultDisciplines`); an invitation can place someone in one of them.
export const inviteDisciplineNames = ["Product", "Engineering", "QA"] as const;
export type InviteDiscipline = (typeof inviteDisciplineNames)[number] | "";
// Most invitations during setup bring in the people who review what Product
// writes; the choice is shown on every invitation and can be changed.
export const defaultInviteDiscipline: InviteDiscipline = "Engineering";
export const draftSchema = z.object({
  step: z.number().int().min(0).max(2),
  // Null until chosen here: what the organization uses now.
  parts: organizationPartsSchema.nullable().default(null),
  // The project was named with the organization, so setup asks only when
  // the person goes back to it.
  named: z.boolean().default(false),
  name: z.string().max(120),
  key: z.string().max(10),
  keyTouched: z.boolean(),
  visibility: z.enum(projectVisibilities).default("members"),
  invites: z.array(z.string().max(320)).max(50),
  // The discipline each invited person starts with in the new project, by
  // its default name ("" for none); setup resolves names to the project's
  // disciplines once it exists.
  inviteDisciplines: z
    .record(z.string().max(320), z.enum(["", ...inviteDisciplineNames]))
    .default({}),
});
export type Draft = z.infer<typeof draftSchema>;
export const emptyDraft: Draft = {
  step: steps.parts,
  parts: null,
  named: false,
  name: "",
  key: "",
  keyTouched: false,
  visibility: "members",
  invites: [],
  inviteDisciplines: {},
};
export const draftKey = (userId: string, organizationId: string) =>
  `lictory:setup:${userId}:${organizationId}`;

/** Carries the project chosen while creating the organization into setup. */
export function seedSetupDraft(
  userId: string,
  organizationId: string,
  project: { name: string; key: string; visibility: ProjectVisibility },
) {
  try {
    sessionStorage.setItem(
      draftKey(userId, organizationId),
      JSON.stringify({
        ...emptyDraft,
        ...project,
        keyTouched: true,
        named: true,
      } satisfies Draft),
    );
  } catch {
    /* Setup then starts by asking for the project again. */
  }
}
