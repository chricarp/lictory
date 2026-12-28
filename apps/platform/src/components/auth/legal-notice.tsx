import type { ReactNode } from "react";

import { analyticsConfigured } from "@lictory/core/lib/analytics/client";
import { cn } from "@lictory/core/lib/utils";
import { publicConfig } from "@lictory/platform/lib/public-config";
import { AuthLink } from "@lictory/platform/components/auth/auth-layout";
import { rich } from "@lictory/core/i18n/rich";
import { tr } from "@lictory/core/i18n/text";

// The installation operator's own notices (LEGAL_TERMS_URL,
// LEGAL_PRIVACY_URL). Lictory publishes no terms on an operator's behalf:
// without them account creation shows no acceptance notice at all.
export function AccountLegalNotice({
  signIn = false,
  className = "mb-6",
}: {
  signIn?: boolean;
  className?: string;
}) {
  const { termsUrl, privacyUrl } = publicConfig.legal;
  if (!termsUrl && !privacyUrl) return null;
  const links = {
    terms: (text: ReactNode) => <AuthLink href={termsUrl!}>{text}</AuthLink>,
    privacy: (text: ReactNode) => (
      <AuthLink href={privacyUrl!}>{text}</AuthLink>
    ),
  };
  const acceptance =
    termsUrl && privacyUrl
      ? signIn
        ? rich(
            "If continuing creates a new account, you agree to the <terms>Terms of Service</terms> and acknowledge the <privacy>Privacy Notice</privacy>.",
            links,
          )
        : rich(
            "By creating an account, you agree to the <terms>Terms of Service</terms> and acknowledge the <privacy>Privacy Notice</privacy>.",
            links,
          )
      : termsUrl
        ? signIn
          ? rich(
              "If continuing creates a new account, you agree to the <terms>Terms of Service</terms>.",
              links,
            )
          : rich(
              "By creating an account, you agree to the <terms>Terms of Service</terms>.",
              links,
            )
        : signIn
          ? rich(
              "If continuing creates a new account, you acknowledge the <privacy>Privacy Notice</privacy>.",
              links,
            )
          : rich(
              "By creating an account, you acknowledge the <privacy>Privacy Notice</privacy>.",
              links,
            );
  return (
    <p
      className={cn(
        "text-center text-xs leading-5 text-muted-foreground",
        className,
      )}
    >
      {acceptance}
      {privacyUrl &&
        analyticsConfigured() &&
        ` ${tr("Optional analytics is a separate choice in Privacy preferences.")}`}
    </p>
  );
}
