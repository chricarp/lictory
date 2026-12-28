import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { Switch } from "@lictory/ui/switch";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  ReadOnlyNotice,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { message, QueryState, useSettingsQuery } from "./factory-fields";
import { msg, tr } from "@lictory/core/i18n/text";

const title = msg("Someone else must approve work");

export function FactoryApproval() {
  const { organization, isAdmin } = useWorkspace();
  const query = useSettingsQuery<{ required: boolean }>(
    "getFactoryApproval",
    {},
    isAdmin,
  );
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string>();
  if (!isAdmin)
    return (
      <ReadOnlyNotice>
        {tr("Only organization administrators can change approval rules.")}
      </ReadOnlyNotice>
    );
  if (!query.data) return <QueryState query={query} />;
  async function change(required: boolean) {
    setPending(true);
    setProblem(undefined);
    try {
      await callCapability("setFactoryApproval", {
        organizationId: organization.id,
        required,
      });
      query.reload();
    } catch (error) {
      setProblem(message(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <SettingsSection
      id="factory-approval"
      icon={<ShieldCheck />}
      title={tr(title)}
      action={
        <Switch
          aria-label={tr(title)}
          checked={query.data.required}
          disabled={pending}
          onCheckedChange={(next) => void change(next)}
        />
      }
    >
      <SettingsBody className="text-[13px]">
        {tr(
          "A person who didn’t start or steer the agent must approve the latest commit in Lictory before anyone can merge it, including Autopilot. People who started or steered the agent can’t approve or merge its work.",
        )}
        <InlineError>{problem}</InlineError>
      </SettingsBody>
    </SettingsSection>
  );
}
