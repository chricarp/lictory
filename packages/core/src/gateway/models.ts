import { and, eq, isNotNull, type SQLWrapper } from "drizzle-orm";
import {
  aiProvider,
  AI_UNAVAILABLE,
  type AiProviderConfig,
} from "@lictory/core/ai/provider-settings";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import type { Database, Tx } from "@lictory/core/domain/service";
import type { ConnectionRow } from "@lictory/core/gateway/choice";
import {
  pastGateway,
  providerFacts,
  type ModelProvider,
  type ModelWire,
} from "@lictory/machine-protocol/profiles";
import { tr } from "@lictory/core/i18n/text";

// Virtual connection: never copy an installation credential into a tenant.
export const installationId = (organizationId: string) =>
  `installation:${organizationId}`;
export const isInstallation = (
  row: Pick<ConnectionRow, "id" | "organizationId">,
) => row.id === installationId(row.organizationId);

export async function machineAccess(db: Database | Tx) {
  const [row] = await db
    .select({ machines: s.instanceAiSetting.machines })
    .from(s.instanceAiSetting)
    .where(eq(s.instanceAiSetting.id, "instance"));
  return row?.machines ?? false;
}

function machineProtocol(config: AiProviderConfig): {
  provider: ModelProvider;
  wires: ModelWire[];
} {
  const { provider, adapter, apiKey } = config;
  switch (provider) {
    case "openai":
    case "anthropic":
    case "google":
    case "openrouter":
      return { provider, wires: [...providerFacts[provider].wires] };
    case "azure":
      return {
        provider,
        wires: apiKey ? ["openai-responses", "openai-chat"] : [],
      };
    case "vertex":
      return {
        provider,
        wires: config.googleCredentials ? ["openai-chat"] : [],
      };
    case "bedrock":
      return {
        provider,
        wires: apiKey ? ["openai-chat"] : [],
      };
    default:
      return {
        provider: "self-hosted",
        wires: adapter === "openai-compatible" || apiKey ? ["openai-chat"] : [],
      };
  }
}

export function installation(
  organizationId: string,
  machines: boolean,
  config = aiProvider(),
): ConnectionRow | null {
  if (!config) return null;
  const { provider, wires } = machineProtocol(config);
  return {
    id: installationId(organizationId),
    organizationId,
    name: tr("Installation model"),
    ownerId: null,
    provider,
    wires,
    codingTool: null,
    baseUrl: null,
    secret: null,
    models: [{ id: config.model }],
    workModel: null,
    enabled: machines && wires.length > 0,
    problem:
      machines && !wires.length
        ? tr(
            "This provider needs credentials or a protocol that coding tools do not support.",
          )
        : null,
    checkedAt: null,
    removedAt: null,
    createdById: "",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

export const canServeWork = (row: ConnectionRow) =>
  row.ownerId === null &&
  row.enabled &&
  !row.removedAt &&
  !pastGateway(row.provider) &&
  (!!row.secret || providerFacts[row.provider].secret === "optional") &&
  row.wires.length > 0 &&
  row.models.length > 0;

// The directory and the dispatcher must find the same organization override.
// The partial unique index allows at most one. Absence means installation default.
export const workSelection = (organizationId: string | SQLWrapper) =>
  and(
    eq(s.modelConnection.organizationId, organizationId),
    isNotNull(s.modelConnection.workModel),
  );

export async function modelForWork(db: Database | Tx, organizationId: string) {
  const [chosen] = await db
    .select()
    .from(s.modelConnection)
    .where(workSelection(organizationId));
  if (!chosen) return installation(organizationId, false);
  return canServeWork(chosen) &&
    chosen.models.some((m) => m.id === chosen.workModel)
    ? chosen
    : null;
}

export async function requireWorkModel(
  db: Database | Tx,
  organizationId: string,
) {
  const row = await modelForWork(db, organizationId);
  if (!row)
    throw new DomainError(
      "unavailable",
      tr(
        "Work & Spaces needs a model. Ask an administrator to choose one in Organization settings → Models.",
      ),
      undefined,
      AI_UNAVAILABLE,
    );
  return row;
}
