import { useRouter } from "@lictory/platform/lib/navigation";
import { useState } from "react";

import {
  FormField,
  FormMessage,
  ValidatedForm,
} from "@lictory/platform/components/auth/form-field";
import { NewPasswordFields } from "@lictory/platform/components/auth/password-field";
import { Button } from "@lictory/ui/button";
import { authClient } from "@lictory/platform/lib/auth-client";
import { formValue } from "@lictory/core/lib/utils";
import { identifyUser, track } from "@lictory/core/lib/analytics/client";
import { errorText, tr } from "@lictory/core/i18n/text";

export function SignUpForm({
  callbackURL = "/",
  defaultEmail,
}: {
  callbackURL?: string;
  defaultEmail?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const formData = new FormData(event.currentTarget);
    const password = formValue(formData, "password");

    setPending(true);
    const email = formValue(formData, "email");
    track("sign_up_submitted", { method: "email" });
    const result = await authClient.signUp.email({
      name: formValue(formData, "name"),
      email,
      password,
      callbackURL: `/verify-email?verified=1&callbackUrl=${encodeURIComponent(callbackURL)}`,
    });

    if (result.error) {
      track("sign_up_failed", {
        method: "email",
        status_code: result.error.status ?? 0,
      });
      setError(
        errorText(result.error, tr("We could not create your account.")),
      );
      setPending(false);
      return;
    }

    if (result.data?.user.id) identifyUser(result.data.user.id);

    router.push(
      `/verify-email?email=${encodeURIComponent(email)}&callbackUrl=${encodeURIComponent(callbackURL)}`,
    );
  }

  return (
    <ValidatedForm onSubmit={onSubmit} className="grid gap-4">
      <FormField
        id="name"
        name="name"
        label={tr("Full name")}
        autoComplete="name"
        required
      />
      <FormField
        id="email"
        name="email"
        label={tr("Work email")}
        type="email"
        autoComplete="email"
        placeholder={tr("e.g. you@company.com")}
        defaultValue={defaultEmail}
        required
      />
      <NewPasswordFields confirm={false} />
      <FormMessage>{error}</FormMessage>
      <Button
        size="lg"
        type="submit"
        className="mt-1 w-full"
        disabled={pending}
      >
        {pending ? tr("Creating account…") : tr("Create account")}
      </Button>
    </ValidatedForm>
  );
}
