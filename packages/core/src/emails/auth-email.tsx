import type { ReactElement } from "react";

import { tr } from "@lictory/core/i18n/text";
import { ResetPasswordEmail } from "@lictory/core/emails/reset-password";
import { VerifyEmail } from "@lictory/core/emails/verify-email";

export type AuthEmailMessage =
  | {
      type: "verification";
      to: string;
      name: string;
      actionUrl: string;
    }
  | {
      type: "password-reset";
      to: string;
      name: string;
      actionUrl: string;
    };

type RenderedAuthEmail = {
  subject: string;
  text: string;
  react: ReactElement;
};

// Written in the active language: call it inside `inLocale`.
export function createAuthEmail(message: AuthEmailMessage): RenderedAuthEmail {
  const { name, actionUrl } = message;
  if (message.type === "verification") {
    return {
      subject: tr("Verify your Lictory email"),
      text: [
        tr("Hi {name},", { name }),
        tr(
          "Confirm your email address for Lictory. This link expires in one hour.",
        ),
        `${tr("Verify email")}: ${actionUrl}`,
        tr("If you did not request this, ignore this email."),
      ].join("\n\n"),
      react: VerifyEmail({ name, verificationUrl: actionUrl }),
    };
  }

  return {
    subject: tr("Reset your Lictory password"),
    text: [
      tr("Hi {name},", { name }),
      tr(
        "Someone requested a password reset for your Lictory account. This link expires in one hour.",
      ),
      `${tr("Reset password")}: ${actionUrl}`,
      tr("If you did not request this, ignore this email."),
    ].join("\n\n"),
    react: ResetPasswordEmail({ name, resetUrl: actionUrl }),
  };
}
