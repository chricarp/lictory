import { createHash } from "node:crypto";

import type { AuthEmailMessage } from "@lictory/core/emails/auth-email";
import { loadMessages } from "@lictory/core/i18n/messages";
import { inLocale, type Locale } from "@lictory/core/i18n/text";
import { sendEmail } from "@lictory/core/lib/mailer";

export async function sendAuthEmail(message: AuthEmailMessage, locale: Locale) {
  // The templates (React Email) load with the first email, not at boot.
  const { createAuthEmail } = await import("@lictory/core/emails/auth-email");
  const email = inLocale(await loadMessages(locale), () =>
    createAuthEmail(message),
  );
  await sendEmail({
    to: message.to,
    subject: email.subject,
    text: email.text,
    react: email.react,
    idempotencyKey: createIdempotencyKey(message),
  });
}

export function deliverAuthEmail(message: AuthEmailMessage, locale: Locale) {
  // Serverless requests must await delivery before the invocation can freeze.
  // Propagate provider failures so the auth flow cannot report a false success.
  return sendAuthEmail(message, locale);
}

function createIdempotencyKey(message: AuthEmailMessage) {
  const digest = createHash("sha256")
    .update(`${message.type}:${message.to}:${message.actionUrl}`)
    .digest("hex");

  return `lictory-auth-${digest}`;
}
