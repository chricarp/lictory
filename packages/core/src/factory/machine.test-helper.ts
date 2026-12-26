import type { Database } from "@lictory/core/domain/service";
import {
  addMachine,
  REPOSITORY,
} from "@lictory/core/factory/machines/machines.test-helper";
import { setSessionWorkspaceResolver } from "@lictory/core/factory/ports";
import type { CodingTool } from "@lictory/machine-protocol/profiles";
import { modelConnection } from "@lictory/core/db/schema";
import { encryptSecret } from "@lictory/core/gateway/providers";

// A machine and a single model for tests of the domains that dispatch work.
// Tests of the code host install their own workspace resolver.
export async function connectMachine(
  db: Database,
  organizationId: string,
  owner: string,
  options: {
    codeHost?: boolean;
    personal?: boolean;
    slots?: number;
    // Besides Claude Code.
    tools?: CodingTool[];
  } = {},
) {
  process.env.DELIVERY_CREDENTIALS_KEY ??= "gateway-test-key-0123456789abcdef";
  process.env.PLATFORM_URL ??= "https://lictory.example.test";
  if (!options.codeHost)
    setSessionWorkspaceResolver({
      address: async (_tx, session) => session.repositoryUrl ?? REPOSITORY,
      resolve: async () => null,
      known: async () => null,
    });
  const machine = await addMachine(db, organizationId, owner, {
    personal: options.personal,
    report: {
      slots: options.slots ?? 4,
      harnesses: ["claude" as const, ...(options.tools ?? [])].map((id) => ({
        id,
        version: "2.1.0",
      })),
    },
  });
  const id = crypto.randomUUID();
  await db.insert(modelConnection).values({
    id,
    organizationId,
    createdById: owner,
    name: "Models",
    provider: "anthropic",
    wires: ["anthropic-messages"],
    baseUrl: "https://models.example.test",
    models: [{ id: "big" }],
    secret: encryptSecret(
      { id, organizationId },
      "sk-test-only-0123456789012345",
    ),
  });
  return machine;
}
