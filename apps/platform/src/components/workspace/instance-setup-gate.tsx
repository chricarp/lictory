import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, Clock, Sparkles } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { LogoMark } from "@lictory/ui/logo";
import { StatusChip } from "@lictory/ui/status-chip";
import { signOut } from "@lictory/platform/lib/account";
import { Link } from "@lictory/platform/lib/navigation";
import { useSessionUser } from "@lictory/platform/lib/session";
import {
  AuthHeading,
  frameCardClass,
  frameGroundClass,
  frameMarkClass,
} from "@lictory/platform/components/auth/auth-layout";
import { PersonAvatar } from "@lictory/platform/components/identity/actor";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { PageTitle } from "@lictory/platform/routes/title";

const adminSteps = [
  "Choose a provider",
  "Add credentials or an endpoint",
  "Test and save",
] as const;

// Work & Spaces needs a language model. Until an instance administrator
// connects one, an organization that uses it shows this screen instead of
// its workspace; it lifts by itself when the directory says a model is
// connected. Nothing below it handles a missing model. The Factory's agents
// bring their own, so an organization that uses only the Factory opens.
export function InstanceSetupGate({
  children,
  needed,
  onBack,
}: {
  children: ReactNode;
  // Whether Work & Spaces is used; setup knows it before the organization.
  needed?: boolean;
  // Setup's way back to the question what Lictory is used for.
  onBack?: () => void;
}) {
  const { directory, organization } = useWorkspace();
  const user = useSessionUser();
  if (directory.ai.connected || !(needed ?? organization.parts.work))
    return children;
  const admin = user.instanceAdmin;
  const title = admin ? "Connect an AI model" : "Lictory is being set up";
  return (
    <main className={frameGroundClass}>
      <PageTitle title={title} />
      <div className="lictory-enter flex w-full max-w-[440px] flex-1 flex-col">
        <span aria-hidden className={frameMarkClass}>
          <LogoMark className="size-9" />
        </span>
        <section className={frameCardClass}>
          <div
            aria-hidden
            className="mx-auto mb-5 grid size-11 place-items-center rounded-2xl bg-tray text-foreground ring-1 ring-border ring-inset"
          >
            <Sparkles className="size-5" strokeWidth={1.75} />
          </div>
          <AuthHeading
            title={title}
            description={
              admin
                ? "Work & Spaces needs a language model before anyone can use it."
                : "An instance administrator needs to connect a language model before this workspace can open."
            }
          />
          {admin ? (
            <>
              <ol className="space-y-3 rounded-2xl bg-tray p-4 ring-1 ring-border ring-inset">
                {adminSteps.map((step, index) => (
                  <li key={step} className="flex items-center gap-3">
                    <span
                      aria-hidden
                      className="grid size-5 shrink-0 place-items-center rounded-full bg-card text-[11px] font-semibold text-muted-foreground tabular-nums shadow-(--shadow-border)"
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0 text-[13px] leading-5 font-medium text-foreground">
                      {step}
                    </span>
                  </li>
                ))}
              </ol>
              <Button
                size="lg"
                className="mt-6 w-full"
                render={<Link href={paths.admin("ai")} />}
              >
                Connect a model
                <ArrowRight aria-hidden className="size-4" />
              </Button>
            </>
          ) : (
            <div
              role="status"
              className="rounded-2xl bg-tray p-4 ring-1 ring-border ring-inset"
            >
              <StatusChip tone="attention" icon={<Clock />}>
                Waiting for an administrator
              </StatusChip>
              <p className="mt-2.5 text-[13px] leading-5 text-pretty text-muted-foreground">
                Keep this tab open.{" "}
                <span className="font-medium text-foreground">
                  {organization.name}
                </span>{" "}
                opens by itself once a model is saved.
              </p>
            </div>
          )}
          {onBack && (
            <Button
              variant="ghost"
              size="lg"
              className="mt-2 w-full"
              onClick={onBack}
            >
              <ArrowLeft aria-hidden className="size-4" />
              Back
            </Button>
          )}
          <div className="mt-6 flex items-center justify-between gap-3 border-t border-border pt-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <PersonAvatar person={user} size={32} />
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Signed in as</p>
                <p
                  title={user.email}
                  className="truncate text-[13px] font-medium text-foreground"
                >
                  {user.email}
                </p>
              </div>
            </div>
            <Button variant="secondary" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </section>
      </div>
    </main>
  );
}
