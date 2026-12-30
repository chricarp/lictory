import { DomainError } from "@lictory/core/domain/errors";
import { authorize, type Database } from "@lictory/core/domain/service";
import { insertAgent, type AgentInput } from "@lictory/core/factory/agents";
import { assertPerson } from "@lictory/core/factory/authority";
import type {
  AgentEntity,
  ResponsibilityEntity,
} from "@lictory/core/factory/entities";
import {
  insertResponsibility,
  type ResponsibilityInput,
} from "@lictory/core/factory/responsibilities";
import { roleTemplate } from "@lictory/core/factory/roles";
import type { SessionActor } from "@lictory/core/factory/sessions";
import { factoryWrite } from "@lictory/core/factory/store";
import { tr } from "@lictory/core/i18n/text";

// Hiring an agent (docs/internals/agents-at-work.md#roles-you-can-hire):
// one person's act that creates the agent, its first steering version and
// the responsibilities they chose, in one transaction. A role template
// only prefilled the form; what is created is exactly what the person
// submitted, and if any part is refused nothing is created.

export const MAX_HIRE_RESPONSIBILITIES = 10;

export type HireInput = AgentInput & {
  // The role template the form started from, recorded in the audit log.
  roleTemplate?: string;
  responsibilities?: (ResponsibilityInput & { responsibilityId?: string })[];
};

export async function hireAgent(
  db: Database,
  actor: SessionActor,
  organizationId: string,
  input: HireInput,
  agentId: string = crypto.randomUUID(),
): Promise<{ agent: AgentEntity; responsibilities: ResponsibilityEntity[] }> {
  const { roleTemplate: templateId, responsibilities = [], ...agent } = input;
  const template = templateId ? roleTemplate(templateId) : undefined;
  if (templateId && !template)
    throw new DomainError("validation", tr("Unknown role."));
  if (responsibilities.length > MAX_HIRE_RESPONSIBILITIES)
    throw new DomainError(
      "validation",
      tr(
        "Add at most {limit} responsibilities when hiring; add the rest on the agent's page.",
        { limit: MAX_HIRE_RESPONSIBILITIES },
      ),
    );
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, actor.userId, organizationId);
    // Agents never hire agents, nor give one work.
    assertPerson(actor.agent, "hiring an agent");
    const hired = await insertAgent(
      tx,
      actor.userId,
      organizationId,
      agent,
      agentId,
      template && { roleTemplate: template.id, version: template.version },
    );
    // A retried hire returns what the first one created, once.
    if (!hired.created) return { agent: hired.agent, responsibilities: [] };
    const given: ResponsibilityEntity[] = [];
    for (const responsibility of responsibilities)
      given.push(
        await insertResponsibility(tx, actor, {
          ...responsibility,
          organizationId,
          agentId,
        }),
      );
    return { agent: hired.agent, responsibilities: given };
  });
}
