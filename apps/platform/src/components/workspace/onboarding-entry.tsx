import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "@lictory/platform/lib/navigation";
import { Link } from "@lictory/platform/lib/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Mail,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { authClient } from "@lictory/platform/lib/auth-client";
import { useSessionState } from "@lictory/platform/lib/session";
import { firstName } from "@lictory/platform/lib/session-state";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { DotArt } from "@lictory/ui/dot-art";
import { framePictureClass } from "@lictory/platform/components/auth/auth-layout";
import { CreateOrganization } from "@lictory/platform/components/workspace/onboarding";
import {
  OnboardingFrame,
  OnboardingHeading,
  Choice,
  Steps,
  setupLabels,
} from "@lictory/platform/components/workspace/onboarding-frame";
import { tr, errorText } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

type Invite = {
  id: string;
  organizationName: string;
  organizationId: string;
  status: string;
  expiresAt: Date | string;
};
export function OnboardingEntry({
  userId,
  userName,
  email,
  invitations = [],
  createOnly = false,
}: {
  userId?: string;
  userName?: string;
  email?: string;
  invitations?: Invite[];
  createOnly?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  // Instance policy may reserve organization creation to instance
  // administrators; then joining is the only way in (the server refuses
  // creation either way).
  const sessionUser = useSessionState().session?.user;
  const canCreate = sessionUser?.canCreateOrganization ?? false;
  const instanceAdmin = sessionUser?.instanceAdmin ?? false;
  const requested = createOnly ? "create" : params.get("intent");
  const intent = canCreate ? requested : createOnly ? "unavailable" : "join";
  const [invites, setInvites] = useState(invitations);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [accepting, setAccepting] = useState<string>();
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const result = await authClient.organization.listUserInvitations();
      if (result.error)
        throw new Error(
          errorText(result.error, tr("Could not check invitations.")),
        );
      setInvites(
        (result.data ?? []).filter(
          (i) =>
            i.status === "pending" &&
            new Date(i.expiresAt).getTime() > Date.now(),
        ),
      );
      setError(undefined);
    } catch (e) {
      setError(errorText(e, tr("Could not check invitations. Try again.")));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (intent !== "join") return;
    const check = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [intent, refresh]);
  const pending = invites.filter((i) => i.status === "pending");
  const choose = (value: string) => router.replace(`/?intent=${value}`);
  return (
    <OnboardingFrame
      // Creating an organization is the first of setup's steps, so the count
      // starts here rather than on the page after it.
      {...(intent === "create" && { labels: setupLabels, stage: 0 })}
    >
      <Steps step={intent ?? "discover"} direction={intent ? 1 : -1}>
        <OnboardingHeading
          title={
            intent === "unavailable"
              ? tr("Organizations are created by your administrator")
              : intent === "join"
                ? canCreate
                  ? tr("Join your organization")
                  : userName
                    ? tr("Welcome, {name}.", { name: firstName(userName) })
                    : tr("Join your organization")
                : intent === "create"
                  ? tr("Create your organization")
                  : userName
                    ? tr("Welcome, {name}.", { name: firstName(userName) })
                    : tr("Welcome to Lictory")
          }
        >
          {intent === "unavailable"
            ? tr("Ask them to create one, or to add you to an existing one.")
            : intent === "join"
              ? canCreate
                ? undefined
                : tr(
                    "Your organization’s administrators add you with an invitation.",
                  )
              : intent === "create"
                ? tr("Name your company and its first project.")
                : undefined}
        </OnboardingHeading>
        {!intent && (
          <div className="space-y-3">
            <Choice
              title={tr("Join my organization")}
              icon={<Mail />}
              onClick={() => choose("join")}
            >
              {pending.length > 0 ? (
                <span className="font-medium text-link">
                  {tr(
                    {
                      one: "{count} invitation waiting",
                      other: "{count} invitations waiting",
                    },
                    { count: pending.length },
                  )}
                </span>
              ) : (
                tr("Your company already uses Lictory.")
              )}
            </Choice>
            <Choice
              title={tr("Create an organization")}
              icon={<Building2 />}
              onClick={() => choose("create")}
            >
              {tr("Set up Lictory for your company.")}
            </Choice>
          </div>
        )}
        {intent === "create" && (
          <CreateOrganization
            userId={userId}
            onBack={
              !createOnly && canCreate ? () => router.replace("/") : undefined
            }
          />
        )}
        {instanceAdmin && !intent && (
          <div className="mt-3">
            <Choice
              title={tr("Open the admin console")}
              icon={<ShieldCheck />}
              onClick={() => router.push(paths.admin())}
            >
              {tr("Accounts and organizations on this installation.")}
            </Choice>
          </div>
        )}
        {intent === "join" && (
          <div className="space-y-4">
            {pending.length ? (
              pending.map((invite) => (
                <div
                  key={invite.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
                >
                  <p className="font-medium">{invite.organizationName}</p>
                  <Button
                    size="lg"
                    disabled={Boolean(accepting)}
                    onClick={async () => {
                      setAccepting(invite.id);
                      setError(undefined);
                      try {
                        const result =
                          await authClient.organization.acceptInvitation({
                            invitationId: invite.id,
                          });
                        if (result.error)
                          throw new Error(
                            errorText(
                              result.error,
                              tr("Could not accept invitation."),
                            ),
                          );
                        const joined =
                          await authClient.organization.getFullOrganization({
                            query: { organizationId: invite.organizationId },
                          });
                        router.push(
                          joined.data ? paths.org(joined.data.slug) : "/",
                        );
                      } catch (e) {
                        setError(
                          errorText(e, tr("Could not accept invitation.")),
                        );
                      } finally {
                        setAccepting(undefined);
                      }
                    }}
                  >
                    {accepting === invite.id ? tr("Joining…") : tr("Join")}
                    <ArrowRight className="size-4" />
                  </Button>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed p-6">
                <DotArt kind="inbox" className={framePictureClass} />
                <h2 className="type-column">{tr("No invitation yet")}</h2>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {rich("Ask an admin to invite {email}.", {
                    email: (
                      <span className="font-medium break-all text-foreground">
                        {email}
                      </span>
                    ),
                  })}
                </p>
              </div>
            )}
            <Button
              variant="secondary"
              size="lg"
              disabled={busy}
              onClick={() => void refresh()}
            >
              <RefreshCw className="size-4" />
              {busy ? tr("Checking…") : tr("Check invitations")}
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error}
          </p>
        )}
        {intent === "join" && !createOnly && canCreate && (
          <Button
            variant="ghost"
            className="mt-6 -ml-3"
            onClick={() => router.replace("/")}
          >
            <ArrowLeft className="size-4" />
            {tr("Back")}
          </Button>
        )}
        {createOnly && (
          <Link href="/" className="mt-7 block text-sm text-muted-foreground">
            {tr("Back")}
          </Link>
        )}
      </Steps>
    </OnboardingFrame>
  );
}
