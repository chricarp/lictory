import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { MissingState } from "@lictory/ui/status-page";
import { signOut } from "@lictory/platform/lib/account";
import { Link } from "@lictory/platform/lib/navigation";
import { useSessionUser } from "@lictory/platform/lib/session";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { PageTitle } from "@lictory/platform/routes/title";

// Lictory needs a language model. Until an instance administrator connects
// one, every organization shows this screen instead of its workspace; it
// lifts by itself when the directory says a model is connected. Nothing
// below it handles a missing model.
export function InstanceSetupGate({ children }: { children: ReactNode }) {
  const { directory } = useWorkspace();
  const user = useSessionUser();
  if (directory.ai.connected) return children;
  const admin = user.instanceAdmin;
  const title = admin ? "Connect an AI model" : "Lictory is being set up";
  return (
    <main className="min-h-dvh">
      <PageTitle title={title} />
      <MissingState
        icon={Sparkles}
        title={title}
        action={
          admin ? (
            <Button render={<Link href={paths.admin("ai")} />}>
              Connect a model
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => void signOut()}>
              Sign out
            </Button>
          )
        }
      >
        {admin
          ? "Lictory needs a language model before anyone can use it: a cloud provider, or one on your own servers."
          : "An instance administrator is connecting an AI model. This page opens by itself when it is done."}
      </MissingState>
    </main>
  );
}
