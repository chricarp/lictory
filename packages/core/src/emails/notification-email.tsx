import { Link, Text } from "@react-email/components";

import {
  authEmailLayout,
  emailLinkColor,
  emailParagraph,
  type EmailBrand,
} from "@lictory/core/emails/components/auth-email-layout";
import { palette } from "@lictory/core/branding/palette";
import { rich } from "@lictory/core/i18n/rich";
import { tr } from "@lictory/core/i18n/text";

export type NotificationEmailProps = {
  organizationName: string;
  headline: string;
  body: string | null;
  title: string | null;
  actionUrl: string;
  preferencesUrl: string;
  brand?: EmailBrand;
};

export function NotificationEmail({
  organizationName,
  headline,
  body,
  title,
  actionUrl,
  preferencesUrl,
  brand,
}: NotificationEmailProps) {
  return authEmailLayout({
    preview: headline,
    heading: headline,
    actionLabel: tr("Open in Lictory"),
    actionUrl,
    brand,
    footerText: rich(
      "Sent because of your notification settings in {organizationName}. <link>Change settings</link>.",
      {
        organizationName,
        link: (text) => (
          <Link href={preferencesUrl} style={{ color: emailLinkColor(brand) }}>
            {text}
          </Link>
        ),
      },
    ),
    children: (
      <>
        {title && (
          <Text
            style={{
              ...emailParagraph,
              color: palette.light.text,
              fontWeight: 600,
            }}
          >
            {title}
          </Text>
        )}
        {body && <Text style={emailParagraph}>{body}</Text>}
      </>
    ),
  });
}

NotificationEmail.PreviewProps = {
  organizationName: "Acme",
  headline: "Ada Lovelace requested Engineering review of PAY-142",
  body: "Revision 3 · required",
  title: "Retry failed card payments",
  actionUrl: "https://lictory.example.com/acme/items/PAY-142",
  preferencesUrl: "https://lictory.example.com/acme/inbox/settings",
} satisfies NotificationEmailProps;

export default NotificationEmail;
