import { useState } from "react";
import { RefreshCw, Wrench } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { listCodingAgents } from "@lictory/core/factory/machines/versions";
import type { AgentStep } from "@lictory/machine-protocol/agent-versions";
import { absoluteTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { StatusChip } from "@lictory/ui/status-chip";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  Choice,
  QueryState,
  SettingsDialog,
  useSettingsQuery,
} from "@lictory/platform/components/settings/factory-fields";
import { Panel } from "@lictory/platform/components/shell/panel";
import { FactoryPage } from "./parts";
import { factoryPaths } from "./paths";

type Tool = Awaited<ReturnType<typeof listCodingAgents>>[number];

const modes = {
  automatic: "Automatic",
  held: "Updates paused",
  fixed: "Fixed version",
  off: "Off",
};

export function CodingTools() {
  const { organization, isAdmin } = useWorkspace();
  const query = useSettingsQuery<{ codingAgents: Tool[] }>("listCodingAgents");
  const [editing, setEditing] = useState<Tool>();
  const org = organization.slug;
  return (
    <FactoryPage
      title="Coding tools"
      icon={<Wrench />}
      back={{ href: factoryPaths.machines(org), label: "Back to machines" }}
      actions={
        <Button variant="secondary" onClick={query.reload}>
          <RefreshCw aria-hidden /> Refresh
        </Button>
      }
    >
      {!query.data ? (
        <QueryState query={query} />
      ) : (
        query.data.codingAgents.map((tool) => (
          <Panel
            key={tool.id}
            title={tool.label}
            actions={
              <>
                <StatusChip>{modes[tool.mode]}</StatusChip>
                {isAdmin && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={"Change " + tool.label}
                    onClick={() => setEditing(tool)}
                  >
                    Change
                  </Button>
                )}
              </>
            }
          >
            <li className="space-y-1 px-3.5 py-3 text-[13px] wrap-anywhere">
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {tool.mode !== "off" && (
                  <span>
                    Target <code>{tool.version ?? "Pending"}</code>
                  </span>
                )}
                <span>
                  Latest <code>{tool.newest ?? "Unknown"}</code>
                </span>
              </div>
              {tool.due && (
                <p className="text-xs text-muted-foreground">
                  Automatic update on {absoluteTime(tool.due)}
                </p>
              )}
              {tool.stopped && (
                <p className="text-warning">
                  Stopped {tool.stopped.version} on {tool.stopped.machine}.{" "}
                  {tool.stopped.reason}
                </p>
              )}
              {tool.problem && <p className="text-warning">{tool.problem}</p>}
            </li>
            {tool.machines.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-baseline justify-between gap-2 px-3.5 py-2 text-[13px]"
              >
                <Link
                  className="rounded-sm wrap-anywhere underline-offset-2 focus-ring outline-none hover:underline"
                  href={factoryPaths.machine(org, m.id)}
                >
                  {m.name}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {m.version ? <code>{m.version}</code> : "Not installed"}
                  {m.next && (
                    <>
                      {" "}
                      → <code>{m.next}</code>
                    </>
                  )}
                </span>
              </li>
            ))}
          </Panel>
        ))
      )}
      {editing && (
        <ChangeTool
          tool={editing}
          close={() => setEditing(undefined)}
          reload={query.reload}
        />
      )}
    </FactoryPage>
  );
}

function ChangeTool({
  tool,
  close,
  reload,
}: {
  tool: Tool;
  close: () => void;
  reload: () => void;
}) {
  const { organization } = useWorkspace();
  const options: { value: AgentStep["step"]; label: string }[] = [];
  if (tool.newest && (tool.version !== tool.newest || tool.stopped))
    options.push({ value: "update", label: "Update to " + tool.newest });
  if (tool.back && tool.back !== tool.version)
    options.push({ value: "back", label: "Go back to " + tool.back });
  options.push({ value: "automatic", label: "Update automatically" });
  if (tool.choices.length)
    options.push({ value: "fix", label: "Stay on one version" });
  if (tool.mode !== "off") options.push({ value: "off", label: "Turn off" });
  const [step, setStep] = useState<AgentStep["step"]>(options[0]!.value);
  const [version, setVersion] = useState(tool.choices[0] ?? "");
  return (
    <SettingsDialog
      title={"Change " + tool.label}
      action={step === "off" ? "Turn off" : "Apply"}
      danger={step === "off"}
      disabled={step === "automatic" && tool.mode === "automatic"}
      onClose={close}
      save={async () => {
        const change: AgentStep = step === "fix" ? { step, version } : { step };
        await callCapability("changeCodingAgent", {
          organizationId: organization.id,
          tool: tool.id,
          change,
        });
        reload();
        close();
      }}
    >
      <Choice
        label="On all machines"
        value={step}
        onChange={setStep}
        options={options}
      />
      {step === "fix" && (
        <Choice
          label="Version"
          options={tool.choices.map((value) => ({ value, label: value }))}
          value={version}
          onChange={setVersion}
        />
      )}
      <p className="text-muted-foreground">
        {step === "off"
          ? "Machines remove this tool after running tasks finish. New tasks that need it will wait."
          : step === "back"
            ? "Automatic updates pause until you turn them back on or choose an update."
            : "One machine tries a new version before the others update. Running tasks keep their version."}
      </p>
    </SettingsDialog>
  );
}
