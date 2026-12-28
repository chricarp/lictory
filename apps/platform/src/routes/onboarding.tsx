import { Invitation } from "@lictory/platform/components/app/invitation";
import { OnboardingEntry } from "@lictory/platform/components/workspace/onboarding-entry";
import { useSearchParams } from "@lictory/platform/lib/navigation";
import { useSessionUser } from "@lictory/platform/lib/session";
import { PageTitle } from "@lictory/platform/routes/title";
import { tr } from "@lictory/core/i18n/text";

// Creating or joining an organization: pages of their own chunk, apart from
// the layout every signed-in page loads.

export function NewOrganizationPage() {
  const user = useSessionUser();
  return (
    <>
      <PageTitle title={tr("Create organization")} />
      <OnboardingEntry userId={user.id} createOnly />
    </>
  );
}

export function InvitationPage() {
  const id = useSearchParams().get("id") ?? undefined;
  return (
    <>
      <PageTitle title={tr("Invitation")} />
      <Invitation id={id} />
    </>
  );
}
