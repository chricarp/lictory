import { Text } from "@react-email/components";

import {
  authEmailLayout,
  emailParagraph,
} from "@lictory/core/emails/components/auth-email-layout";
import { tr } from "@lictory/core/i18n/text";

export type ResetPasswordEmailProps = {
  name: string;
  resetUrl: string;
};

export function ResetPasswordEmail({
  name,
  resetUrl,
}: ResetPasswordEmailProps) {
  return authEmailLayout({
    preview: tr("Reset your Lictory password."),
    heading: tr("Reset your password"),
    actionLabel: tr("Reset password"),
    actionUrl: resetUrl,
    children: (
      <>
        <Text style={emailParagraph}>
          {name.trim() ? tr("Hi {name},", { name: name.trim() }) : tr("Hi,")}
        </Text>
        <Text style={emailParagraph}>
          {tr(
            "Someone requested a password reset for your Lictory account. This link expires in one hour.",
          )}
        </Text>
      </>
    ),
  });
}

ResetPasswordEmail.PreviewProps = {
  name: "Alex Morgan",
  resetUrl: "https://lictory.example.com/reset-password?token=preview",
} satisfies ResetPasswordEmailProps;

export default ResetPasswordEmail;
