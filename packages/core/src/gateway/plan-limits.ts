import { and, asc, eq, isNull, ne, or } from "drizzle-orm";
import type { PlanUsage } from "@lictory/core/contracts/usage";
import * as s from "@lictory/core/db/schema";
import {
  authorize,
  isAdmin,
  type Database,
} from "@lictory/core/domain/service";

// The organization's plans and the reader's own, with what the machines that
// are signed in to them last heard about their limits. The same account on
// two machines is one.
export async function getPlanLimits(
  db: Database,
  userId: string,
  organizationId: string,
): Promise<{ plans: PlanUsage[] }> {
  const admin = isAdmin(await authorize(db, userId, organizationId));
  const c = s.modelConnection;
  const m = s.machineSignIn;
  const rows = await db
    .select({
      id: c.id,
      name: c.name,
      tool: c.codingTool,
      ownerId: c.ownerId,
      runnerId: s.runner.id,
      account: m.account,
      limits: m.limits,
    })
    .from(c)
    .leftJoin(
      m,
      and(
        eq(m.connectionId, c.id),
        eq(m.organizationId, organizationId),
        ne(m.state, "ended"),
        eq(m.leaving, false),
      ),
    )
    .leftJoin(
      s.runner,
      and(
        eq(s.runner.id, m.runnerId),
        eq(s.runner.organizationId, organizationId),
        isNull(s.runner.revokedAt),
      ),
    )
    .where(
      and(
        eq(c.organizationId, organizationId),
        eq(c.provider, "plan"),
        isNull(c.removedAt),
        or(isNull(c.ownerId), eq(c.ownerId, userId)),
      ),
    )
    .orderBy(asc(c.name), asc(c.id), asc(m.account), asc(s.runner.id));
  type Plan = PlanUsage & { seen: Map<string, PlanUsage["accounts"][number]> };
  const plans = new Map<string, Plan>();
  for (const { id, name, tool, ownerId, runnerId, account, limits } of rows) {
    if (!tool) continue;
    const plan: Plan = plans.get(id) ?? {
      id,
      name,
      tool,
      personal: ownerId !== null,
      accounts: [],
      seen: new Map(),
    };
    plans.set(id, plan);
    if (!runnerId) continue;
    const key = account ?? runnerId;
    const known = plan.seen.get(key);
    if (!known) {
      const first = { account: admin || ownerId ? account : null, limits };
      plan.seen.set(key, first);
      plan.accounts.push(first);
    } else if (
      limits &&
      (!known.limits || known.limits.checkedAt < limits.checkedAt)
    )
      known.limits = limits;
  }
  return {
    plans: [...plans.values()].map(({ seen: _, ...plan }) => plan),
  };
}
