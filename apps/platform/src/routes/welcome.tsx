import { useEffect, useState } from "react";
import { safeCallbackPath } from "@lictory/core/lib/paths";
import { LoadingState } from "@lictory/ui/spinner";
import { HandleForm } from "@lictory/platform/components/auth/handle-form";
import { useSearchParams } from "@lictory/platform/lib/navigation";
import { PageTitle } from "@lictory/platform/routes/title";
import {
  OnboardingFrame,
  OnboardingHeading,
} from "@lictory/platform/components/workspace/onboarding-frame";
import { tr } from "@lictory/core/i18n/text";

// Choosing a handle starts setting up: its own chunk, drawn like the
// onboarding steps that follow it (with their animations), so the sign-in
// pages load none of that.

type Suggestions = { current: string | null; suggestions: string[] };

// Required step for every new account (email or social) before the app. The
// route guarantees a signed-in session without a handle.
export function WelcomePage() {
  const destination = safeCallbackPath(useSearchParams().get("next"));
  const [data, setData] = useState<Suggestions>();
  useEffect(() => {
    let cancelled = false;
    fetch("/api/handle", { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as
          (Suggestions & { error?: { message?: string } }) | null;
        if (!response.ok || !body)
          throw new Error(
            body?.error?.message ?? "Handle suggestions are unavailable.",
          );
        return body;
      })
      .then((body) => !cancelled && setData(body))
      .catch(() => {
        // Choosing a handle never depends on suggestions.
        if (!cancelled) setData({ current: null, suggestions: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);
  // The first step of setting up: drawn like the steps that follow it.
  return (
    <OnboardingFrame accountLink={false}>
      <PageTitle title={tr("Choose your handle")} />
      <OnboardingHeading title={tr("Choose your handle")}>
        {tr("How others @mention you.")}
      </OnboardingHeading>
      {data ? (
        <HandleForm
          initial={data.suggestions[0] ?? ""}
          suggestions={data.suggestions}
          next={destination}
        />
      ) : (
        <LoadingState label={tr("Preparing suggestions")} />
      )}
    </OnboardingFrame>
  );
}
