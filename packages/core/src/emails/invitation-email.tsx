import { Text } from "@react-email/components";
import {
  authEmailLayout,
  emailParagraph,
  type EmailBrand,
} from "@lictory/core/emails/components/auth-email-layout";
import { intlLocale, tr } from "@lictory/core/i18n/text";

export type InvitationEmailMessage = {
  to: string;
  inviterName: string;
  organizationName: string;
  existingUser: boolean;
  actionUrl: string;
  expiresAt: Date;
  brand?: EmailBrand;
};

// Written in the active language: call it inside `inLocale`.
export function createInvitationEmail(message: InvitationEmailMessage) {
  const { inviterName, organizationName, existingUser, actionUrl } = message;
  const introduction = tr(
    "{inviterName} invited you to join {organizationName} on Lictory.",
    { inviterName, organizationName },
  );
  const instructions = existingUser
    ? tr("Sign in with {email} to accept.", { email: message.to })
    : tr(
        "Create a Lictory account with {email}, verify your email, then accept.",
        { email: message.to },
      );
  const expiry = tr("This invitation expires on {time}.", {
    time: message.expiresAt.toLocaleString(intlLocale(), {
      dateStyle: "long",
      timeStyle: "long",
      timeZone: "UTC",
    }),
  });
  const actionLabel = existingUser
    ? tr("Review invitation")
    : tr("Create account and join");
  const unexpected = tr(
    "If you were not expecting this invitation, ignore it.",
  );
  return {
    subject: tr("{inviterName} invited you to {organizationName} on Lictory", {
      inviterName,
      organizationName,
    }),
    text: [
      introduction,
      instructions,
      expiry,
      `${actionLabel}: ${actionUrl}`,
      unexpected,
    ].join("\n\n"),
    react: authEmailLayout({
      preview: introduction,
      heading: tr("Join {organizationName}", { organizationName }),
      actionLabel,
      actionUrl,
      brand: message.brand,
      footerText: unexpected,
      children: (
        <>
          <Text style={emailParagraph}>{introduction}</Text>
          <Text style={emailParagraph}>{instructions}</Text>
          <Text style={emailParagraph}>{expiry}</Text>
        </>
      ),
    }),
  };
}
