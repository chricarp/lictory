import { useEffect, useState } from "react";
import { Webhook } from "lucide-react";
import type { AgentEventPolicy } from "@lictory/core/agent-events/subscriptions";
import { callCapability } from "@lictory/core/capabilities/client";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { Switch } from "@lictory/ui/switch";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { errorText, tr } from "@lictory/core/i18n/text";

// Organization settings → Security → Agent event webhooks: whether the
// organization's events (identifiers and short titles) may be sent to
// webhook destinations its members register for their agents, and to which
// hosts. The delivery worker applies it to every event, so a change takes
// effect for existing destinations too.
export function OrganizationWebhookPolicy() {
  const { organization } = useWorkspace();
  const [policy, setPolicy] = useState<AgentEventPolicy>();
  const [allowed, setAllowed] = useState(true);
  const [restricted, setRestricted] = useState(false);
  const [hosts, setHosts] = useState("");
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  const show = (next: AgentEventPolicy) => {
    setPolicy(next);
    setAllowed(next.webhooksAllowed);
    setRestricted(next.allowedHosts !== null);
    setHosts(next.allowedHosts?.join(", ") ?? "");
  };
  useEffect(() => {
    callCapability<AgentEventPolicy>("getAgentEventPolicy", {
      organizationId: organization.id,
    }).then(show, (e: unknown) =>
      setError(errorText(e, tr("Could not load."))),
    );
  }, [organization.id]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    setSaved(false);
    try {
      show(
        await callCapability<AgentEventPolicy>("setAgentEventPolicy", {
          organizationId: organization.id,
          webhooksAllowed: allowed,
          allowedHosts: restricted
            ? hosts
                .split(/[\s,]+/)
                .map((h) => h.trim())
                .filter(Boolean)
            : null,
          expectedVersion: policy?.version,
        }),
      );
      setSaved(true);
    } catch (e) {
      setError(errorText(e, tr("Not saved.")));
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsSection
      id="webhooks"
      icon={<Webhook />}
      title={tr("Event webhooks")}
      footer={tr(
        "Events include identifiers and short titles. Changes apply to existing destinations at once.",
      )}
    >
      <SettingsBody>
        <form
          onSubmit={save}
          className="space-y-3 text-[13px]"
          aria-label={tr("Webhook policy")}
        >
          <label className="flex items-center gap-2 font-medium">
            <Switch
              checked={allowed}
              disabled={!policy}
              onCheckedChange={setAllowed}
            />
            {tr("Allow webhook destinations")}
          </label>
          {allowed && (
            <>
              <label className="flex items-center gap-2 font-medium">
                <Switch
                  checked={restricted}
                  disabled={!policy}
                  onCheckedChange={setRestricted}
                />
                {tr("Only to these hosts")}
              </label>
              {restricted && (
                <label className="block font-medium">
                  {tr("Hosts")}
                  <Input
                    value={hosts}
                    onChange={(e) => setHosts(e.target.value)}
                    placeholder={tr(
                      "e.g. hooks.example.com, *.agents.example.com",
                    )}
                    className="mt-1.5 h-8 rounded-md font-mono text-xs"
                  />
                  <span className="mt-1 block text-xs font-normal text-muted-foreground">
                    {tr("Exact names, or *.example.com for subdomains")}
                  </span>
                </label>
              )}
            </>
          )}
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" disabled={!policy || pending}>
              {pending ? tr("Saving…") : tr("Save")}
            </Button>
            {saved && (
              <span role="status" className="text-xs text-success">
                {tr("Saved.")}
              </span>
            )}
          </div>
          <InlineError>{error}</InlineError>
        </form>
      </SettingsBody>
    </SettingsSection>
  );
}
