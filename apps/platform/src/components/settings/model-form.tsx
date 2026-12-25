import { useState } from "react";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  ModelConnectionView,
  ModelView,
} from "@lictory/core/gateway/connections";
import {
  codingToolIds,
  codingTools,
  providerFacts,
  modelProviders,
  type CodingTool,
  type ModelProvider,
} from "@lictory/machine-protocol/profiles";
import { Switch } from "@lictory/ui/switch";
import { Button } from "@lictory/ui/button";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { Choice, Field, SettingsDialog } from "./factory-fields";

const providers = modelProviders
  .filter((p) => p !== "tool-token" && p !== "plan")
  .map((value) => ({
    value,
    label: value === "self-hosted" ? "Other" : providerFacts[value].label,
  }));
const plans = codingToolIds.flatMap((value) => {
  const plan = codingTools[value].plan;
  return plan ? [{ value, label: plan.label }] : [];
});

function draft(model?: ModelView) {
  const price = model?.ownPrice ? model.price : null;
  return {
    key: crypto.randomUUID(),
    id: model?.id ?? "",
    label: model?.label ?? undefined,
    input: String(price?.input ?? ""),
    output: String(price?.output ?? ""),
    cached: String(price?.cachedInput ?? ""),
  };
}

export function ModelForm({
  connection,
  tool,
  onClose,
  onSaved,
}: {
  connection?: ModelConnectionView;
  tool?: CodingTool;
  onClose: () => void;
  onSaved: (c: ModelConnectionView) => void;
}) {
  const { organization, isAdmin } = useWorkspace();
  // Plans and personal keys serve only agents on machines.
  const { factory } = organization.parts;
  const [provider, setProvider] = useState<ModelProvider>(
    connection?.provider ?? (tool === "codex" ? "openai" : "anthropic"),
  );
  const [codingTool, setTool] = useState<CodingTool>(
    connection?.codingTool ?? (tool && codingTools[tool].plan ? tool : "codex"),
  );
  const [name, setName] = useState<string>();
  const [enabled, setEnabled] = useState(connection?.enabled ?? true);
  const [key, setKey] = useState("");
  const [address, setAddress] = useState(connection?.settings?.baseUrl ?? "");
  const [own, setOwn] = useState(!isAdmin);
  const [models, setModels] = useState(
    () => connection?.models.map(draft) ?? [],
  );
  const [edited, setEdited] = useState(false);
  const plan = provider === "plan" ? codingTools[codingTool].plan : null;
  const facts = providerFacts[provider];
  const canShare = isAdmin && (!plan || plan.shared);
  const personal = !canShare || own;
  const defaultName = connection?.name ?? plan?.label ?? facts.label;
  function changeProvider(next: ModelProvider) {
    setKey("");
    setAddress("");
    setModels([]);
    setEdited(false);
    setProvider(next);
    setName(undefined);
  }
  async function save() {
    const details = {
      organizationId: organization.id,
      name: name ?? defaultName,
      ...(!plan && {
        key: key || undefined,
        baseUrl: address.trim() || null,
        models: edited
          ? models.map((m) => ({
              id: m.id,
              label: m.label,
              price:
                m.input || m.output
                  ? {
                      input: Number(m.input),
                      output: Number(m.output),
                      cachedInput: m.cached ? Number(m.cached) : undefined,
                    }
                  : undefined,
            }))
          : undefined,
      }),
    };
    const result = await (connection
      ? callCapability<{ connection: ModelConnectionView }>(
          "updateModelConnection",
          { ...details, connectionId: connection.id, enabled },
        )
      : callCapability<{ connection: ModelConnectionView }>("connectModel", {
          ...details,
          provider,
          personal,
          codingTool: plan ? codingTool : null,
        }));
    setKey("");
    onSaved(result.connection);
  }
  return (
    <SettingsDialog
      title={connection ? "Edit connection" : "Connect a model"}
      action={connection ? "Save changes" : plan ? "Add plan" : "Connect"}
      onClose={onClose}
      save={save}
    >
      {!connection && (
        <>
          {factory && (
            <Segmented
              aria-label="Connect with"
              value={plan ? "plan" : "key"}
              onValueChange={(v) =>
                changeProvider(
                  v === "plan"
                    ? "plan"
                    : tool === "codex"
                      ? "openai"
                      : "anthropic",
                )
              }
            >
              <SegmentedItem value="key">Provider key</SegmentedItem>
              <SegmentedItem value="plan">Coding plan</SegmentedItem>
            </Segmented>
          )}
          {plan ? (
            <Choice
              label="Plan"
              value={codingTool}
              onChange={setTool}
              options={plans}
            />
          ) : (
            <Choice
              label="Provider"
              value={provider}
              onChange={changeProvider}
              options={providers}
            />
          )}
        </>
      )}
      {!plan && (!facts.baseUrl || connection?.settings?.baseUrl) && (
        <Field
          label="Server address"
          type="url"
          required={!facts.baseUrl}
          maxLength={500}
          placeholder={facts.baseUrlHint ?? "https://models.example.com/v1"}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          hint="Use the address for the API, including its path."
        />
      )}
      {!plan && (
        <Field
          label={
            connection?.settings?.hasKey
              ? "Replace key (optional)"
              : facts.secretHint
          }
          type="password"
          autoComplete="new-password"
          maxLength={8192}
          required={
            !connection?.settings?.hasKey && facts.secret === "required"
          }
          value={key}
          onChange={(e) => setKey(e.target.value)}
          hint={
            connection?.settings?.hasKey
              ? "Leave blank to keep the key. A new address needs the key again."
              : "The key stays private. A check asks for one word, which the provider may bill."
          }
        />
      )}
      <Field
        label="Connection name"
        required
        maxLength={80}
        value={name ?? defaultName}
        onChange={(e) => setName(e.target.value)}
      />
      {connection && (
        <div className="space-y-1.5">
          <label className="flex items-center gap-2 font-medium">
            <Switch checked={enabled} onCheckedChange={setEnabled} />
            {factory
              ? "Allow agents to use this connection"
              : "Use this connection"}
          </label>
          {!enabled && (
            <p className="text-xs text-warning">
              Tasks using this connection wait until you turn it on again or
              choose another.
            </p>
          )}
        </div>
      )}
      {!connection && (factory || !canShare) && (
        <div className="space-y-1.5">
          {canShare ? (
            <Choice
              label="Who can use it"
              value={personal ? "own" : "org"}
              onChange={(v) => setOwn(v === "own")}
              options={[
                { value: "org", label: "Organization" },
                { value: "own", label: "Only me" },
              ]}
            />
          ) : (
            <p className="font-medium">Personal connection</p>
          )}
          {personal && (
            <p className="text-xs text-muted-foreground">
              Only you can start and guide tasks that use it.
            </p>
          )}
        </div>
      )}
      {plan ? (
        <p className="text-muted-foreground">
          Sign in on each machine that runs {codingTools[codingTool].label}. The
          login stays on that machine. Only one task can use it there at a time.
        </p>
      ) : (
        <details className="group">
          <summary className="cursor-pointer rounded-sm font-medium focus-ring outline-none">
            Models and prices {models.length > 0 && "(" + models.length + ")"}
          </summary>
          <p className="my-2 text-xs text-muted-foreground">
            Leave the list empty to use the provider’s models. The first is the
            default. Prices are US dollars per million tokens.
          </p>
          {models.map((m, i) => {
            function patch(change: Partial<typeof m>) {
              setEdited(true);
              setModels(
                models.map((row) => (row === m ? { ...row, ...change } : row)),
              );
            }
            return (
              <div
                key={m.key}
                className="mb-3 space-y-2 rounded-lg bg-muted/50 p-3"
              >
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Field
                      label={"Model ID " + (i + 1)}
                      required
                      maxLength={200}
                      value={m.id}
                      onChange={(e) =>
                        patch({ id: e.target.value, label: undefined })
                      }
                      placeholder="e.g. team-coder"
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="mb-1.5"
                    variant="ghost"
                    onClick={() => {
                      setEdited(true);
                      setModels(models.filter((row) => row !== m));
                    }}
                  >
                    Remove
                  </Button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(["input", "cached", "output"] as const).map((field) => (
                    <Field
                      key={field}
                      label={
                        field === "input"
                          ? "Input"
                          : field === "cached"
                            ? "Cached"
                            : "Output"
                      }
                      type="number"
                      step="0.000001"
                      min={0}
                      max={10000}
                      required={
                        field !== "cached" &&
                        !!(m.input || m.cached || m.output)
                      }
                      value={m[field]}
                      onChange={(e) => patch({ [field]: e.target.value })}
                    />
                  ))}
                </div>
              </div>
            );
          })}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={models.length >= 200}
            onClick={() => {
              setEdited(true);
              setModels([...models, draft()]);
            }}
          >
            Add model
          </Button>
        </details>
      )}
    </SettingsDialog>
  );
}
