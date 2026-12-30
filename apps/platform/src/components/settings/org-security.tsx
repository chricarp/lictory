import { useCallback, useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { Button } from "@lictory/ui/button";
import { Switch } from "@lictory/ui/switch";
import { Badge } from "@lictory/ui/primitives";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  ReadOnlyNotice,
  SettingsBody,
  SettingsList,
  SettingsSection,
  SettingsSubheading,
} from "@lictory/platform/components/workspace/settings-section";
import { errorText, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

type Security = {
  requireTwoFactor: boolean;
  actorTwoFactorEnabled: boolean;
  members: {
    userId: string;
    name: string;
    email: string;
    role: "admin" | "member";
    twoFactorEnabled: boolean;
  }[];
};

// Organization settings → Security: whether members need two-factor
// authentication before they can open the organization, and recovery for a
// member who lost their authenticator. The server enforces both.
export function OrganizationSecurity() {
  const { organization, isAdmin, userId } = useWorkspace();
  const [security, setSecurity] = useState<Security>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [pending, setPending] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSecurity(
        await callCapability<Security>("getOrganizationSecurity", {
          organizationId: organization.id,
        }),
      );
    } catch (e) {
      setError(errorText(e, tr("Security settings failed to load.")));
    }
  }, [organization.id]);

  useEffect(() => {
    if (!isAdmin) return;
    callCapability<Security>("getOrganizationSecurity", {
      organizationId: organization.id,
    }).then(setSecurity, (e: unknown) =>
      setError(errorText(e, tr("Security settings failed to load."))),
    );
  }, [isAdmin, organization.id]);

  if (!isAdmin)
    return (
      <ReadOnlyNotice>
        {tr("Only organization administrators can see security settings.")}
      </ReadOnlyNotice>
    );

  const required = security?.requireTwoFactor ?? false;
  const without = security?.members.filter((m) => !m.twoFactorEnabled) ?? [];
  const canRequire = security?.actorTwoFactorEnabled ?? false;

  async function setRequired(next: boolean) {
    setPending("policy");
    setError(undefined);
    setNotice(undefined);
    try {
      await callCapability("setTwoFactorRequirement", {
        organizationId: organization.id,
        required: next,
      });
      await load();
    } catch (e) {
      setError(errorText(e, tr("Not saved.")));
    } finally {
      setPending(null);
    }
  }

  async function reset(member: Security["members"][number]) {
    setPending(member.userId);
    setError(undefined);
    setNotice(undefined);
    try {
      await callCapability("resetMemberTwoFactor", {
        organizationId: organization.id,
        userId: member.userId,
      });
      setNotice(
        tr(
          "Two-factor reset for {member}. They set it up again at next sign-in.",
          { member: member.name },
        ),
      );
      setConfirmReset(null);
      await load();
    } catch (e) {
      setError(errorText(e, tr("Not reset.")));
    } finally {
      setPending(null);
    }
  }

  return (
    <SettingsSection
      id="two-factor"
      icon={<ShieldCheck />}
      title={tr("Require two-factor authentication")}
      description={tr(
        "Applies to password sign-ins. Google and Microsoft sign-ins use the provider's own checks.",
      )}
      action={
        <Switch
          aria-label={tr("Require two-factor authentication")}
          checked={required}
          disabled={!security || pending !== null || (!required && !canRequire)}
          onCheckedChange={(next) => void setRequired(next)}
        />
      }
    >
      <SettingsBody className="space-y-2 text-[13px]">
        <p>
          {!security
            ? tr("Loading…")
            : required
              ? without.length === 0
                ? tr("Required. Every member has two-factor authentication.")
                : tr(
                    {
                      one: "Required. {count} member has not turned it on and cannot open the organization.",
                      other:
                        "Required. {count} members have not turned it on and cannot open the organization.",
                    },
                    { count: without.length },
                  )
              : tr("Not required.")}
        </p>
        {security && !required && !canRequire && (
          <p className="text-muted-foreground">
            {rich(
              "Turn on two-factor for your own account in <link>Account settings</link> first, so you are not locked out.",
              {
                link: (text) => (
                  <Link
                    href={`/account?returnTo=${encodeURIComponent(location.pathname)}#two-factor`}
                    className="font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {text}
                  </Link>
                ),
              },
            )}
          </p>
        )}
        <InlineError>{error}</InlineError>
        {notice && (
          <p role="status" className="text-xs text-success">
            {notice}
          </p>
        )}
      </SettingsBody>
      <div className="border-t border-border">
        <SettingsSubheading>{tr("Members")}</SettingsSubheading>
        <SettingsList
          isEmpty={!security || security.members.length === 0}
          empty={security ? tr("No members") : tr("Loading…")}
        >
          {security?.members.map((member) => (
            <div
              key={member.userId}
              className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-[13px]"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{member.name}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {member.email}
                </div>
              </div>
              {member.twoFactorEnabled ? (
                <Badge tone="good">{tr("Two-factor on")}</Badge>
              ) : (
                <Badge tone={required ? "warning" : "neutral"}>
                  {tr("Two-factor off")}
                </Badge>
              )}
              {member.twoFactorEnabled &&
                member.userId !== userId &&
                (confirmReset === member.userId ? (
                  <span className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={pending !== null}
                      onClick={() => reset(member)}
                    >
                      {pending === member.userId
                        ? tr("Resetting…")
                        : tr("Confirm reset")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmReset(null)}
                    >
                      {tr("Cancel")}
                    </Button>
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending !== null}
                    aria-label={tr(
                      "Reset two-factor authentication for {member}",
                      { member: member.name },
                    )}
                    onClick={() => setConfirmReset(member.userId)}
                  >
                    {tr("Reset two-factor")}
                  </Button>
                ))}
            </div>
          ))}
        </SettingsList>
        <p className="border-t border-border px-5 py-3 text-xs leading-5 text-muted-foreground">
          {tr(
            "Confirm the person's identity outside Lictory before a reset. Removes their authenticator and backup codes; password and passkeys stay.",
          )}
        </p>
      </div>
    </SettingsSection>
  );
}
