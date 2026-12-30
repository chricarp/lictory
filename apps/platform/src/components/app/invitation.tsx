import { useEffect, useState } from "react";
import { useRouter } from "@lictory/platform/lib/navigation";
import { Link } from "@lictory/platform/lib/navigation";
import { authClient } from "@lictory/platform/lib/auth-client";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { toast } from "@lictory/ui/toast";
import {
  OnboardingFrame,
  OnboardingHeading,
} from "@lictory/platform/components/workspace/onboarding-frame";
import { errorText, listText, tr, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

export function Invitation({ id }: { id?: string }) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [details, setDetails] = useState<{
    organizationName: string;
    email: string;
    organizationSlug: string;
  }>();
  useEffect(() => {
    let cancelled = false;
    if (id)
      void authClient.organization
        .getInvitation({ query: { id } })
        .then((result) => {
          if (cancelled) return;
          if (result.error)
            setError(
              errorText(
                result.error,
                tr(
                  "This invitation is unavailable. Ask your administrator for a new link.",
                ),
              ),
            );
          else setDetails(result.data);
        })
        .catch(() => {
          if (!cancelled)
            setError(
              tr(
                "Could not load this invitation. Check your connection and reload.",
              ),
            );
        });
    return () => {
      cancelled = true;
    };
  }, [id]);
  return (
    <OnboardingFrame>
      <OnboardingHeading
        title={
          details
            ? tr("Join {organizationName}", {
                organizationName: details.organizationName,
              })
            : tr("Join your team’s workspace")
        }
      >
        {details
          ? rich("Invited as {email}.", {
              email: (
                <span className="font-medium text-foreground">
                  {details.email}
                </span>
              ),
            })
          : tr("Sign in with the email address your teammate invited.")}
      </OnboardingHeading>
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {id && details && (
        <Button
          size="lg"
          disabled={pending}
          onClick={async () => {
            setPending(true);
            setError(undefined);
            try {
              const result = await authClient.organization.acceptInvitation({
                invitationId: id,
              });
              if (result.error) throw new Error(errorText(result.error, ""));
              await reportPlacement(id);
              router.push(paths.org(details.organizationSlug));
            } catch (e) {
              setError(
                e instanceof Error && e.message
                  ? e.message
                  : tr("Could not accept invitation. Try again."),
              );
            } finally {
              setPending(false);
            }
          }}
        >
          {pending ? tr("Joining…") : tr("Accept invitation")}
        </Button>
      )}
      <Link
        href="/?intent=join"
        className="mt-6 block text-sm text-muted-foreground hover:text-foreground"
      >
        {tr("Other options")}
      </Link>
    </OnboardingFrame>
  );
}

// Joining always succeeds; say so when the project access the invitation
// promised could not be added, instead of letting the person discover it.
async function reportPlacement(invitationId: string) {
  const response = await fetch(
    `/api/invitations/${encodeURIComponent(invitationId)}/placement`,
  ).catch(() => undefined);
  if (!response?.ok) return;
  const { outcome } = (await response.json()) as {
    outcome: {
      status: "applied" | "partial" | "skipped";
      missing: string[];
      reason?: string;
    } | null;
  };
  if (!outcome || outcome.status === "applied") return;
  toast({
    type: "warning",
    duration: 15000,
    title:
      outcome.status === "partial"
        ? tr("You joined, but {disciplines} access could not be added", {
            // The disciplines' own names, except one that no longer exists.
            disciplines: listText(
              outcome.missing.map((name) =>
                name === "A removed discipline"
                  ? tr("A removed discipline")
                  : name,
              ),
            ),
          })
        : tr("You joined the organization, but not its project"),
    description:
      `${trServer(outcome.reason ?? "")} ${tr("Ask an organization administrator to add you.")}`.trim(),
  });
}
