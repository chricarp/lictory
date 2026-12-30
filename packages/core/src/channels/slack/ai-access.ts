import { eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  isAdmin,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { tr } from "@lictory/core/i18n/text";

// Slack content and AI providers (docs/internals/channels.md#ai). Messages
// written in Slack reach Lictory Intelligence (Litto's channel reads, and
// anything else that sends channel text to the AI provider) only when an
// administrator allowed Lictory Intelligence to read Slack messages: their
// text is third-party content under Slack's terms. Otherwise it is withheld
// from those reads. Lictory never sends Slack data to an AI provider by itself.

export async function intelligenceMayReadSlack(
  db: Database | Tx,
  organizationId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ allowed: s.slackInstallation.intelligenceReads })
    .from(s.slackInstallation)
    .where(eq(s.slackInstallation.organizationId, organizationId));
  return row?.allowed ?? false;
}

export async function setSlackIntelligenceReads(
  db: Database,
  userId: string,
  input: { organizationId: string; allowed: boolean },
) {
  return db.transaction(async (tx) => {
    await lock(tx, input.organizationId);
    const membership = await authorize(tx, userId, input.organizationId);
    if (!isAdmin(membership))
      throw new DomainError(
        "forbidden",
        tr(
          "An organization administrator decides whether Lictory Intelligence reads Slack messages.",
        ),
      );
    const updated = await tx
      .update(s.slackInstallation)
      .set({ intelligenceReads: input.allowed })
      .where(eq(s.slackInstallation.organizationId, input.organizationId))
      .returning({ id: s.slackInstallation.id });
    if (!updated.length)
      throw new DomainError(
        "conflict",
        tr("Connect Slack first."),
        undefined,
        "invalid_state",
      );
    await tx.insert(s.configurationAudit).values({
      organizationId: input.organizationId,
      actorId: userId,
      action: "setSlackIntelligenceReads",
      detail: { allowed: input.allowed },
    });
    return { allowed: input.allowed };
  });
}
