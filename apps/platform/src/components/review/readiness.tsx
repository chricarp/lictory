import { useState } from "react";
import { Link } from "@lictory/platform/lib/navigation";
import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import { relativeTime } from "@lictory/core/lib/work-items";
import type { ReadinessCheck } from "@lictory/core/contracts/protocol";
import { Button } from "@lictory/ui/button";
import { SectionLabel } from "@lictory/ui/primitives";
import { useItem } from "@lictory/platform/components/items/item-context";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { errorText, listText, tr, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Evidence, not a percentage: each check states what it verified and, when it
// fails, what would make it pass.
export function Readiness() {
  const { readiness, item, project, type } = useItem();
  const { directory, organization } = useWorkspace();
  const checks = readiness?.checks ?? [];
  const latest = directory.readiness.find((r) => r.projectId === project.id);
  return (
    <section data-rail-section="readiness" className="scroll-mt-4">
      {/* How many pass is the status card's to say (`ItemWorkflow`). */}
      <SectionLabel className="mb-2">{tr("Readiness")}</SectionLabel>
      {!readiness ? (
        <p className="text-[13px] text-muted-foreground">{tr("Evaluating…")}</p>
      ) : checks.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          {tr(
            "No {type} check applies here, so this item cannot become ready.",
            { type: type.name },
          )}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {checks.map((c) => (
            <CheckRow key={c.key} check={c} />
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        {item.refinementState === "ready" && (
          <>{tr("All checks pass for this revision.")} </>
        )}
        {/* One concept, one name: these checks are the project's
            Definition of Ready, as its settings page calls them. */}
        <Link
          href={paths.projectSettings(
            organization.slug,
            project.key,
            "readiness",
          )}
          className="underline underline-offset-2 hover:text-foreground"
        >
          {tr("Definition of Ready")}
        </Link>
      </p>
      {readiness?.pinned && latest && (
        <p className="mt-1 text-xs text-muted-foreground">
          {rich(
            readiness.policyRevisionNumber
              ? "Kept on Definition of Ready version {number}; moves to <link>version {latestNumber}</link> if it stops being ready or done."
              : "Kept on Definition of Ready defaults; moves to <link>version {latestNumber}</link> if it stops being ready or done.",
            {
              number: readiness.policyRevisionNumber,
              link: (text) => (
                <Link
                  href={paths.projectSettings(
                    organization.slug,
                    project.key,
                    "readiness",
                  )}
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  {text}
                </Link>
              ),
              latestNumber: latest.number,
            },
          )}
        </p>
      )}
    </section>
  );
}

// A failing check caused by an open blocker is red: it stops readiness, it
// is not merely waiting.
const blocks = (check: ReadinessCheck) =>
  !check.passed && check.key.includes("blocking");

function CheckRow({ check }: { check: ReadinessCheck }) {
  return (
    <li className="flex items-start gap-2 text-[13px] leading-5">
      {check.passed ? (
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" />
      ) : blocks(check) ? (
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
      ) : (
        <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1">
        <p className={cn(!check.passed && "text-foreground")}>
          {/* A sign-off is named by people, every other check by Lictory. */}
          {check.signOff && !check.intelligence
            ? check.label
            : trServer(check.label)}
        </p>
        {!check.passed && check.detail && (
          <p className="text-xs text-muted-foreground">
            {trServer(check.detail)}
          </p>
        )}
        {check.intelligence && <IntelligenceEvidence check={check} />}
        {check.signOff && <SignOff check={check} />}
      </div>
    </li>
  );
}

// An automated check, not an approval: it names the review it relies on so
// people can inspect it, and never reads as a discipline's decision.
function IntelligenceEvidence({ check }: { check: ReadinessCheck }) {
  const result = check.intelligence!;
  if (!result.runId || !result.reviewedCurrent) return null;
  return (
    <p className="text-xs text-muted-foreground">
      {result.score !== null
        ? tr("Automated check · Lictory Intelligence review scored {score}", {
            score: result.score,
          })
        : tr("Automated check · Lictory Intelligence review")}
      {result.model && ` · ${result.model}`}
      {result.completedAt && ` · ${relativeTime(result.completedAt)}`}
    </p>
  );
}

// Manual checks are confirmed by a person for the current revision; the
// server decides who may sign off, this only hides controls that would fail.
function SignOff({ check }: { check: ReadinessCheck }) {
  const {
    item,
    base,
    readOnly,
    userId,
    memberName,
    disciplineName,
    mutateConfirmed,
  } = useItem();
  const { directory } = useWorkspace();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const signOff = check.signOff!;
  // On an intelligence check a sign-off is a person overriding the automated
  // result for this revision.
  const override = Boolean(check.intelligence);
  const eligible = directory.disciplines.some(
    (d) =>
      d.projectId === item.projectId &&
      !d.archivedAt &&
      d.userIds.includes(userId) &&
      (signOff.disciplineIds.length === 0 ||
        signOff.disciplineIds.includes(d.id)),
  );
  const who = signOff.disciplineIds.length
    ? listText(signOff.disciplineIds.map(disciplineName), "disjunction")
    : tr("anyone with a discipline in this project");
  const run = async (signedOff: boolean) => {
    setPending(true);
    setError(undefined);
    try {
      await mutateConfirmed({
        type: "signOffReadinessCheck",
        ...base,
        checkId: check.key,
        signedOff,
      });
    } catch (e) {
      setError(errorText(e, tr("The sign-off was not saved.")));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="mt-1 space-y-1">
      {signOff.signedOffBy ? (
        <p className="text-xs text-muted-foreground">
          {tr(override ? "Overridden by {name}" : "Signed off by {name}", {
            name: memberName(signOff.signedOffBy),
          })}
          {signOff.signedOffAt && ` · ${relativeTime(signOff.signedOffAt)}`}
        </p>
      ) : (
        !eligible &&
        !override && (
          <p className="text-xs text-muted-foreground">
            {tr("Signed off by {who}.", { who })}
          </p>
        )
      )}
      {eligible &&
        !readOnly &&
        (!override || Boolean(signOff.signedOffBy) || !check.passed) && (
          <Button
            size="sm"
            variant={signOff.signedOffBy ? "ghost" : "outline"}
            disabled={pending}
            onClick={() => void run(!signOff.signedOffBy)}
          >
            {signOff.signedOffBy
              ? override
                ? tr("Withdraw override")
                : tr("Withdraw sign-off")
              : override
                ? tr("Override for this revision")
                : tr("Sign off")}
          </Button>
        )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
