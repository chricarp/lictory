import { Text } from "@react-email/components";

import {
  authEmailLayout,
  emailParagraph,
} from "@lictory/core/emails/components/auth-email-layout";
import { tr } from "@lictory/core/i18n/text";

export type VerifyEmailProps = {
  name: string;
  verificationUrl: string;
};

export function VerifyEmail({ name, verificationUrl }: VerifyEmailProps) {
  return authEmailLayout({
    preview: tr("Confirm your email address for Lictory."),
    heading: tr("Verify your email"),
    actionLabel: tr("Verify email"),
    actionUrl: verificationUrl,
    children: (
      <>
        <Text style={emailParagraph}>
          {name.trim() ? tr("Hi {name},", { name: name.trim() }) : tr("Hi,")}
        </Text>
        <Text style={emailParagraph}>
          {tr(
            "Confirm your email address for Lictory. This link expires in one hour.",
          )}
        </Text>
      </>
    ),
  });
}

VerifyEmail.PreviewProps = {
  name: "Alex Morgan",
  verificationUrl: "https://lictory.example.com/verify-email?token=preview",
} satisfies VerifyEmailProps;

export default VerifyEmail;
