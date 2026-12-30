import { Outlet } from "@tanstack/react-router";
import { safeCallbackPath } from "@lictory/core/lib/paths";
import { oauthErrorMessage } from "@lictory/core/lib/oauth-errors";
import { Button } from "@lictory/ui/button";
import { DotArt } from "@lictory/ui/dot-art";
import {
  AuthFooter,
  AuthHeading,
  AuthLayout,
  AuthLink,
  framePictureClass,
} from "@lictory/platform/components/auth/auth-layout";
import { ForgotPasswordForm } from "@lictory/platform/components/auth/forgot-password-form";
import { AccountLegalNotice } from "@lictory/platform/components/auth/legal-notice";
import { PasskeySignIn } from "@lictory/platform/components/auth/passkey-sign-in";
import { ResetPasswordForm } from "@lictory/platform/components/auth/reset-password-form";
import { SignInForm } from "@lictory/platform/components/auth/sign-in-form";
import { SignUpForm } from "@lictory/platform/components/auth/sign-up-form";
import { SocialButtons } from "@lictory/platform/components/auth/social-buttons";
import { VerificationStatus } from "@lictory/platform/components/auth/verification-status";
import { Link, useSearchParams } from "@lictory/platform/lib/navigation";
import {
  useAuthProviders,
  useSignInOptions,
} from "@lictory/platform/lib/session";
import { PageTitle } from "@lictory/platform/routes/title";
import { tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Account flows: public pages inside the auth layout. Every destination after
// a step comes from `callbackUrl`/`next` and is limited to this app.

export function AuthRouteLayout() {
  return (
    <AuthLayout>
      <Outlet />
    </AuthLayout>
  );
}

function useCallbackPath(name = "callbackUrl") {
  return safeCallbackPath(useSearchParams().get(name));
}

// Invitation emails send people without an account to sign-up with the
// invitation as their destination.
const fromInvitation = (callbackURL: string) =>
  callbackURL.startsWith("/invitation");

// The address an invitation link was sent to, to start the form with.
function useInvitedEmail(callbackURL: string) {
  const email = useSearchParams().get("email")?.trim();
  return fromInvitation(callbackURL) && email && /^[^\s@]+@[^\s@]+$/.test(email)
    ? email
    : undefined;
}

// Whether this installation lets someone create an account from here
// (instance policy; the server refuses otherwise either way).
function canSignUp(
  signUpMode: "invite" | "closed" | "open",
  callbackURL: string,
) {
  return (
    signUpMode === "open" ||
    (signUpMode === "invite" && fromInvitation(callbackURL))
  );
}

export function SignInPage() {
  const params = useSearchParams();
  const providers = useAuthProviders();
  const { password, ssoName, signUpMode } = useSignInOptions();
  const callbackURL = useCallbackPath();
  const invitedEmail = useInvitedEmail(callbackURL);
  const here = `/sign-in?callbackUrl=${encodeURIComponent(callbackURL)}`;
  return (
    <>
      <PageTitle title={tr("Sign in")} />
      <AuthHeading title={tr("Sign in to Lictory")} />
      <SocialButtons
        providers={providers}
        ssoName={ssoName}
        passwordForm={password}
        callbackURL={callbackURL}
        errorCallbackURL={here}
        error={params.get("error") ?? undefined}
      />
      {/* SSO-only installations: the provider creates accounts as well. */}
      {password && (
        <>
          <PasskeySignIn callbackURL={callbackURL} />
          <SignInForm callbackURL={callbackURL} defaultEmail={invitedEmail} />
          <AuthFooter>
            {canSignUp(signUpMode, callbackURL) ? (
              <>
                {rich("New to Lictory? <link>Create an account</link>", {
                  link: (text) => (
                    <AuthLink
                      href={`/sign-up?callbackUrl=${encodeURIComponent(callbackURL)}`}
                    >
                      {text}
                    </AuthLink>
                  ),
                })}
              </>
            ) : (
              <>
                {signUpMode === "closed"
                  ? tr(
                      "No account yet? Your Lictory administrator creates it for you.",
                    )
                  : tr(
                      "No account yet? Your Lictory administrator or an organization admin invites you.",
                    )}
              </>
            )}
          </AuthFooter>
        </>
      )}
      {/* Account creation through a provider: the notice applies to it too. */}
      <AccountLegalNotice signIn className="mt-6 border-t pt-5" />
    </>
  );
}

export function SignUpPage() {
  const params = useSearchParams();
  const providers = useAuthProviders();
  const { password, ssoName, signUpMode } = useSignInOptions();
  const callbackURL = useCallbackPath();
  const invitedEmail = useInvitedEmail(callbackURL);
  if (signUpMode === "closed")
    return <SignUpClosed callbackURL={callbackURL} />;
  return (
    <>
      <PageTitle title={tr("Create your account")} />
      <AuthHeading
        title={tr("Create your account")}
        description={
          fromInvitation(callbackURL)
            ? tr("Use the email address your invitation was sent to.")
            : signUpMode === "invite"
              ? tr(
                  "Accounts here need an invitation. Use the link in your invitation email.",
                )
              : undefined
        }
      />
      <AccountLegalNotice />
      <SocialButtons
        providers={providers}
        ssoName={ssoName}
        passwordForm={password}
        callbackURL={callbackURL}
        errorCallbackURL={`/sign-up?callbackUrl=${encodeURIComponent(callbackURL)}`}
        error={params.get("error") ?? undefined}
      />
      {password && (
        <SignUpForm callbackURL={callbackURL} defaultEmail={invitedEmail} />
      )}
      <AuthFooter>
        {rich("Already have an account? <link>Sign in</link>", {
          link: (text) => (
            <AuthLink
              href={`/sign-in?callbackUrl=${encodeURIComponent(callbackURL)}`}
            >
              {text}
            </AuthLink>
          ),
        })}
      </AuthFooter>
    </>
  );
}

// Closed installations: accounts are created by instance administrators.
function SignUpClosed({ callbackURL }: { callbackURL: string }) {
  return (
    <>
      <PageTitle title={tr("Accounts are managed by your administrator")} />
      <DotArt kind="inbox" className={framePictureClass} />
      <AuthHeading
        title={tr("Ask your administrator for an account")}
        description={tr(
          "Once yours exists, sign in with the email address they used.",
        )}
      />
      <AuthFooter>
        {rich("Already have an account? <link>Sign in</link>", {
          link: (text) => (
            <AuthLink
              href={`/sign-in?callbackUrl=${encodeURIComponent(callbackURL)}`}
            >
              {text}
            </AuthLink>
          ),
        })}
      </AuthFooter>
    </>
  );
}

export function ForgotPasswordPage() {
  if (!useSignInOptions().password) return <PasswordLoginDisabled />;
  return (
    <>
      <PageTitle title={tr("Reset your password")} />
      <AuthHeading
        title={tr("Reset your password")}
        description={tr("We’ll email you a reset link.")}
      />
      <ForgotPasswordForm />
      <AuthFooter>
        <AuthLink href="/sign-in">{tr("Back to sign in")}</AuthLink>
      </AuthFooter>
    </>
  );
}

export function ResetPasswordPage() {
  const params = useSearchParams();
  const token = params.get("token") ?? undefined;
  if (!useSignInOptions().password) return <PasswordLoginDisabled />;
  // An expired or already used link comes back with ?error=INVALID_TOKEN; say
  // so before anyone types a new password twice.
  if (!token || params.get("error"))
    return (
      <>
        <PageTitle title={tr("Reset link expired")} />
        <AuthHeading
          title={tr("This reset link no longer works")}
          description={tr("Reset links expire after an hour and work once.")}
        />
        <Button
          size="lg"
          className="w-full"
          render={<Link href="/forgot-password" />}
        >
          {tr("Send a new reset link")}
        </Button>
        <AuthFooter>
          <AuthLink href="/sign-in">{tr("Back to sign in")}</AuthLink>
        </AuthFooter>
      </>
    );
  return (
    <>
      <PageTitle title={tr("Choose a new password")} />
      <AuthHeading
        title={tr("Choose a new password")}
        description={tr("At least 10 characters.")}
      />
      <ResetPasswordForm token={token} />
      <AuthFooter>
        <AuthLink href="/sign-in">{tr("Back to sign in")}</AuthLink>
      </AuthFooter>
    </>
  );
}

function PasswordLoginDisabled() {
  return (
    <>
      <PageTitle title={tr("Passwords are turned off")} />
      <AuthHeading
        title={tr("Passwords are turned off")}
        description={tr("Sign in with your company account.")}
      />
      <AuthFooter>
        <AuthLink href="/sign-in">{tr("Back to sign in")}</AuthLink>
      </AuthFooter>
    </>
  );
}

export function VerifyEmailPage() {
  const params = useSearchParams();
  const callbackURL = useCallbackPath();
  return (
    <>
      <PageTitle title={tr("Verify your email")} />
      <VerificationStatus
        callbackURL={callbackURL}
        email={params.get("email") ?? undefined}
        verified={params.get("verified") === "1"}
        errorCode={params.get("error") ?? undefined}
      />
    </>
  );
}

export function AuthErrorPage() {
  const message =
    oauthErrorMessage(useSearchParams().get("error"), "sign-in") ??
    tr("The authentication request could not be completed.");
  return (
    <>
      <PageTitle title={tr("Sign-in interrupted")} />
      <DotArt kind="recovery" className={framePictureClass} />
      <AuthHeading title={tr("Sign-in interrupted")} description={message} />
      <Button size="lg" className="w-full" render={<Link href="/sign-in" />}>
        {tr("Try again")}
      </Button>
    </>
  );
}
