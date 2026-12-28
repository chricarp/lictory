import { useEffect, useState } from "react";
import { Plug, Plus } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { AgentConnectorView } from "@lictory/core/connectors/connectors";
import type { AgentEntity } from "@lictory/core/factory/entities";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { StatusChip } from "@lictory/ui/status-chip";
import { Link } from "@lictory/platform/lib/navigation";
import { Panel } from "@lictory/platform/components/shell/panel";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { InlineError } from "@lictory/platform/components/workspace/settings-section";
import { errorText, tr } from "@lictory/core/i18n/text";

// An agent's connectors (docs/internals/agents-at-work.md#connectors): the
// outside systems the organization connected that this agent may use. Its
// owner gives and takes them away; everyone else sees what it can reach.
// A connector is called with the organization's credential, so giving one
// is giving the agent that system's access, and the panel says so.

type Reading = {
  usesConnectors: boolean;
  connectors: AgentConnectorView[];
};

export function AgentConnectors({ agent }: { agent: AgentEntity }) {
  const { organization, userId, isAdmin } = useWorkspace();
  const [reading, setReading] = useState<Reading>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const mine = agent.ownerId === userId;
  const archived = Boolean(agent.archivedAt);

  useEffect(() => {
    let live = true;
    callCapability<Reading>("listAgentConnectors", {
      organizationId: organization.id,
      agentId: agent.id,
    }).then(
      (r) => live && setReading(r),
      (e: Error) => live && setError(errorText(e, tr("Could not load."))),
    );
    return () => {
      live = false;
    };
  }, [organization.id, agent.id]);

  if (!reading) return error ? <InlineError>{error}</InlineError> : null;
  if (!reading.usesConnectors) return null;

  async function toggle(connector: AgentConnectorView, give: boolean) {
    if (!reading) return;
    const ids = reading.connectors
      .filter((c) => (c.id === connector.id ? give : c.assigned))
      .map((c) => c.id);
    setPending(true);
    setError(undefined);
    try {
      await callCapability("setAgentConnectors", {
        organizationId: organization.id,
        agentId: agent.id,
        connectorIds: ids,
      });
      setReading({
        ...reading,
        connectors: reading.connectors.map((c) =>
          c.id === connector.id ? { ...c, assigned: give } : c,
        ),
      });
    } catch (e) {
      setError(errorText(e, tr("Not saved.")));
    } finally {
      setPending(false);
    }
  }

  const shown = mine
    ? reading.connectors
    : reading.connectors.filter((c) => c.assigned);
  return (
    <div id="connectors" className="scroll-mt-4 space-y-2">
      <Panel
        title={tr("Connectors")}
        icon={<Plug />}
        // How many it has; none given yet still lists the owner's choices
        // (a count of 0 would read as an empty panel).
        count={reading.connectors.filter((c) => c.assigned).length || undefined}
        actions={
          mine &&
          isAdmin &&
          !reading.connectors.length && (
            <Button
              size="sm"
              variant="ghost"
              render={
                <Link href={paths.settings(organization.slug, "connectors")} />
              }
            >
              <Plus className="size-3.5" aria-hidden />
              {tr("Add connector")}
            </Button>
          )
        }
        empty={mine ? tr("No connectors") : undefined}
      >
        {shown.map((connector) => {
          const usable = connector.admitted && connector.enabled;
          const tools = connector.tools.length
            ? connector.tools
                .map((t) =>
                  t.asksFirst
                    ? tr("{name} (asks first)", { name: t.name })
                    : t.name,
                )
                .join(", ")
            : tr("No tools enabled");
          return (
            <li
              key={connector.id}
              className="flex items-start gap-3 px-3.5 py-2.5 text-[13px]"
            >
              {mine && (
                <Checkbox
                  className="mt-1"
                  checked={connector.assigned}
                  disabled={
                    pending || archived || (!connector.assigned && !usable)
                  }
                  onCheckedChange={(checked) =>
                    void toggle(connector, checked === true)
                  }
                  aria-label={tr("Give {agent} {connector}", {
                    agent: agent.name,
                    connector: connector.name,
                  })}
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{connector.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {connector.host}
                  </span>
                  {!connector.enabled && (
                    <StatusChip>{tr("Paused")}</StatusChip>
                  )}
                  {!connector.admitted && (
                    <StatusChip
                      title={tr(
                        "An administrator limited this connector to other agents or projects.",
                      )}
                    >
                      {tr("Not offered to {agent}", { agent: agent.name })}
                    </StatusChip>
                  )}
                </p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {tools}
                </p>
              </div>
            </li>
          );
        })}
      </Panel>
      {mine && reading.connectors.length > 0 && (
        <p className="px-1 text-xs leading-5 text-muted-foreground">
          {tr(
            "Connectors use the organization's token: {agent} gets that system's access, as far as its enabled tools reach.",
            { agent: agent.name },
          )}
        </p>
      )}
      <InlineError>{error}</InlineError>
    </div>
  );
}
