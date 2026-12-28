import { useState } from "react";
import { Link } from "@lictory/platform/lib/navigation";

import {
  AuthFooter,
  AuthHeading,
  AuthLink,
} from "@lictory/platform/components/auth/auth-layout";
import { FormMessage } from "@lictory/platform/components/auth/form-field";
import { Button } from "@lictory/ui/button";
import { authClient } from "@lictory/platform/lib/auth-client";
import { track } from "@lictory/core/lib/analytics/client";
import { rich } from "@lictory/core/i18n/rich";
import { errorText, tr } from "@lictory/core/i18n/text";

export function VerificationStatus({
  email,
  verified,
  errorCode,
  callbackURL = "/",
}: {
  email?: string;
  verified: boolean;
  errorCode?: string;
  callbackURL?: string;
}) {
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [pending, setPending] = useState(false);

  async function resend() {
    if (!email) return;
    setPending(true);
    const result = await authClient.sendVerificationEmail({
      email,
      callbackURL: `/verify-email?verified=1&callbackUrl=${encodeURIComponent(callbackURL)}`,
    });
    if (!result.error) track("verification_email_requested");
    setMessage(
      result.error
        ? {
            tone: "error",
            text: errorText(result.error, tr("We could not resend the email.")),
          }
        : {
            tone: "success",
            text: tr("A fresh verification link is on its way."),
          },
    );
    setPending(false);
  }

  if (verified && !errorCode) {
    return (
      <>
        <AuthHeading title={tr("Email verified")} />
        <Button
          size="lg"
          className="w-full"
          render={<Link href={callbackURL} />}
        >
          {callbackURL.startsWith("/invitation")
            ? tr("Continue to your invitation")
            : tr("Open workspace")}
        </Button>
      </>
    );
  }

  return (
    <>
      <AuthHeading
        title={
          errorCode ? tr("Verification link expired") : tr("Check your inbox")
        }
        description={
          errorCode
            ? tr("Request a new link.")
            : !email
              ? tr("We sent a verification link to your email.")
              : rich("We sent a verification link to {email}.", {
                  email: (
                    <span className="font-medium text-foreground">{email}</span>
                  ),
                })
        }
      />
      <div className="grid gap-4">
        <FormMessage tone={message?.tone}>{message?.text}</FormMessage>
        {email ? (
          <Button
            size="lg"
            variant="secondary"
            className="w-full"
            onClick={resend}
            disabled={pending}
          >
            {pending ? tr("Sending…") : tr("Resend verification email")}
          </Button>
        ) : null}
      </div>
      <AuthFooter>
        <AuthLink
          href={`/sign-in?callbackUrl=${encodeURIComponent(callbackURL)}`}
        >
          {tr("Back to sign in")}
        </AuthLink>
      </AuthFooter>
    </>
  );
}
