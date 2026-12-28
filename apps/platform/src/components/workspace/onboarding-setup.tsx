import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useRouter as useTanStackRouter } from "@tanstack/react-router";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { z } from "zod";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import {
  PROTOCOL,
  mutationSchema,
  onboardingSetupSchema,
  type Mutation,
} from "@lictory/core/contracts/protocol";
import { suggestKey } from "@lictory/core/lib/work-items";
import { handleProblem, normalizeHandle } from "@lictory/core/lib/handles";
import { paths } from "@lictory/core/lib/paths";
import { callCapability } from "@lictory/core/capabilities/client";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { MutationRejected } from "@lictory/platform/data/mutations";
import { useFinishSetup } from "@lictory/platform/components/workspace/finish-setup";
import {
  OnboardingFrame,
  OnboardingHeading,
  Steps,
  setupLabels,
} from "@lictory/platform/components/workspace/onboarding-frame";
import { PartChoice } from "@lictory/platform/components/workspace/part-choice";
import { ProjectFields } from "@lictory/platform/components/workspace/create-project";
import {
  defaultInviteDiscipline,
  draftKey,
  draftSchema,
  emptyDraft,
  inviteDisciplineNames,
  steps,
  type Draft,
  type InviteDiscipline,
} from "@lictory/platform/components/workspace/onboarding-draft";
import { tr, msg, errorText } from "@lictory/core/i18n/text";

const stepLabels = [msg("Uses"), msg("Project"), msg("People")];

const isEmail = (v: string) => z.email().safeParse(v).success;
function parseRecipient(raw: string): string | undefined {
  const value = raw.trim().toLowerCase();
  if (!value) return;
  if (isEmail(value)) return value;
  const handle = normalizeHandle(value);
  return handle && !handleProblem(handle) ? `@${handle}` : undefined;
}

type InviteResult = { recipient: string; error?: string };

// The browser-only draft and an unanswered setup attempt, read when setup
// opens; never another user's partition.
function restoreSetup(storageKey: string, organizationId: string) {
  let draft = emptyDraft;
  let attempt: Mutation | undefined;
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (saved) {
      const parsed = draftSchema.safeParse(JSON.parse(saved));
      if (parsed.success) draft = parsed.data;
    }
    const submitted = sessionStorage.getItem(`${storageKey}:attempt`);
    if (submitted) {
      const parsed = mutationSchema.safeParse(JSON.parse(submitted));
      if (
        parsed.success &&
        parsed.data.organizationId === organizationId &&
        parsed.data.command.type === "createProject" &&
        parsed.data.command.setup
      ) {
        attempt = parsed.data;
        draft = { ...draft, step: steps.people };
      }
    }
  } catch {
    /* Storage is optional; server decisions remain authoritative. */
  }
  return { draft, attempt };
}

export function OnboardingSetup() {
  const { organization, userId, directory, applyConfirmed } = useWorkspace();
  const finishSetup = useFinishSetup();
  const navigator = useTanStackRouter();
  const storageKey = draftKey(userId, organization.id);
  // The workspace remounts per organization, so the key is fixed here.
  const [restored] = useState(() => restoreSetup(storageKey, organization.id));
  const [draft, setDraft] = useState<Draft>(restored.draft);
  const [direction, setDirection] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const attempt = useRef<Mutation | undefined>(restored.attempt);
  const [uncertain, setUncertain] = useState(restored.attempt !== undefined);
  // Setup is saved; these invitations still need delivery confirmation.
  const [invited, setInvited] = useState<{
    projectId: string;
    results: InviteResult[];
  }>();
  const container = useRef<HTMLFormElement>(null);
  // A restored later step moves focus to its heading, as any step change does.
  const previousStep = useRef(emptyDraft.step);
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(draft));
    } catch {
      /* Private browsers may disable storage. */
    }
  }, [draft, storageKey]);
  useEffect(() => {
    if (previousStep.current !== draft.step)
      container.current?.querySelector("h1")?.focus({ preventScroll: true });
    previousStep.current = draft.step;
  }, [draft.step]);
  const update = (patch: Partial<Draft>) =>
    setDraft((d) => ({ ...d, ...patch }));
  // A draft without a choice shows what the server has.
  const parts = draft.parts ?? organization.parts;
  // A project named with the organization is behind the question: Back
  // still corrects it, since its key cannot change once it exists.
  const flow = draft.named
    ? [steps.project, steps.parts, steps.people]
    : [steps.parts, steps.project, steps.people];
  const position = Math.max(0, flow.indexOf(draft.step as never));
  const go = (offset: number) => {
    const next = flow[position + offset];
    if (next === undefined) return;
    setDirection(Math.sign(offset));
    setError(undefined);
    update({ step: next });
  };
  const effectiveKey = draft.keyTouched ? draft.key : suggestKey(draft.name);
  const valid = {
    [steps.parts]: true,
    [steps.project]: Boolean(
      draft.name.trim() && /^[A-Z][A-Z0-9]{1,9}$/.test(effectiveKey),
    ),
    [steps.people]: true,
  };
  const setupValid = flow.every((s) => valid[s]);

  const chooseParts = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await callCapability("setOrganizationParts", {
        organizationId: organization.id,
        ...parts,
      });
      go(1);
    } catch (e) {
      setError(
        errorText(
          e,
          tr("Could not save your choice. Check your connection and retry."),
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  // The project's disciplines arrive through synchronization shortly after
  // the server created it; an invitation names one by its id.
  const latestDirectory = useRef(directory);
  useEffect(() => {
    latestDirectory.current = directory;
  }, [directory]);
  const projectDisciplines = async (projectId: string) => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const found = latestDirectory.current.disciplines.filter(
        (d) => d.projectId === projectId && !d.archivedAt,
      );
      if (found.length || Date.now() > deadline) return found;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  };

  // Invited people join the first project in the discipline chosen for
  // them, so their first screen is its work and reviews can be asked of
  // them, not an organization they cannot do anything in yet.
  const sendInvites = async (recipients: string[], projectId: string) => {
    const results: InviteResult[] = [];
    const chosen = (recipient: string) =>
      draft.inviteDisciplines[recipient] ?? defaultInviteDiscipline;
    const disciplines =
      parts.work && recipients.some((r) => chosen(r))
        ? await projectDisciplines(projectId)
        : [];
    // Sequential keeps each Better Auth invitation and email attempt independent.
    for (const recipient of recipients) {
      try {
        const response = await fetch("/api/invitations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId: organization.id,
            recipient: recipient.replace(/^@/, ""),
            placement: {
              projectId,
              disciplineIds: disciplines
                .filter((d) => d.name === chosen(recipient))
                .map((d) => d.id),
            },
          }),
        });
        const body: unknown = await response.json().catch(() => null);
        results.push(
          response.ok
            ? { recipient }
            : {
                recipient,
                error: errorText(
                  z
                    .object({ error: z.object({ message: z.string() }) })
                    .safeParse(body).data?.error,
                  tr("The invitation could not be sent."),
                ),
              },
        );
      } catch {
        results.push({
          recipient,
          error: tr("Check your connection and retry."),
        });
      }
    }
    return results;
  };
  const finish = () => {
    try {
      sessionStorage.removeItem(storageKey);
      sessionStorage.removeItem(`${storageKey}:attempt`);
    } catch {}
    // The organization layout keeps setup in place until navigation finishes.
    void navigator
      .navigate({
        href:
          parts.work && !directory.ai.connected
            ? paths.settings(organization.slug, "models")
            : paths.org(organization.slug),
        replace: true,
      })
      .finally(finishSetup);
  };
  const retryInvites = async () => {
    if (!invited) return;
    setBusy(true);
    const failed = invited.results
      .filter((r) => r.error)
      .map((r) => r.recipient);
    const retried = await sendInvites(failed, invited.projectId);
    const merged = invited.results.map(
      (r) => retried.find((x) => x.recipient === r.recipient) ?? r,
    );
    setInvited({ projectId: invited.projectId, results: merged });
    setBusy(false);
    if (merged.every((r) => !r.error)) finish();
  };

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (!attempt.current) {
        // Planning and readiness start from strong defaults (continuous
        // flow, story points, warn when work starts early); the project's
        // settings change them once the team has met them. Tasks for agents
        // have neither an estimate nor a specification to be ready.
        const setup = onboardingSetupSchema.parse({
          readinessPolicy: parts.work ? "warn" : "off",
          iterationMode: "off",
          estimateScale: parts.work ? "fibonacci" : "none",
          iterationWeeks: 2,
          iterationStartDay: 1,
          invitations: draft.invites.length,
        });
        attempt.current = mutationSchema.parse({
          protocol: PROTOCOL,
          id: crypto.randomUUID(),
          organizationId: organization.id,
          command: {
            type: "createProject",
            projectId: crypto.randomUUID(),
            name: draft.name.trim(),
            key: effectiveKey,
            visibility: draft.visibility,
            setup,
          },
        });
        try {
          sessionStorage.setItem(
            `${storageKey}:attempt`,
            JSON.stringify(attempt.current),
          );
        } catch {
          /* In-memory retry still retains the same id. */
        }
      }
      setUncertain(true);
      try {
        // The same mutation ID makes a retry after an unclear outcome
        // idempotent: the server answers from its receipt.
        await applyConfirmed(attempt.current);
      } catch (e) {
        // A definitive domain answer: the next attempt is a new mutation.
        if (
          e instanceof MutationRejected &&
          e.details.category !== "unavailable" &&
          e.details.category !== "server"
        ) {
          attempt.current = undefined;
          setUncertain(false);
          try {
            sessionStorage.removeItem(`${storageKey}:attempt`);
          } catch {}
        }
        throw e;
      }
      const command = attempt.current.command;
      if (command.type !== "createProject") return;
      if (draft.invites.length) {
        const results = await sendInvites(draft.invites, command.projectId);
        if (results.some((r) => r.error)) {
          // The workspace exists; report each invitation instead of one failure.
          setInvited({ projectId: command.projectId, results });
          return;
        }
      }
      finish();
    } catch (e) {
      setError(
        errorText(
          e,
          tr("Could not save setup. Check your connection and retry."),
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  if (invited) {
    const failed = invited.results.filter((r) => r.error);
    const sent = invited.results.length - failed.length;
    return (
      <OnboardingFrame
        title={tr("Set up {organization} · Lictory", {
          organization: organization.name,
        })}
      >
        <OnboardingHeading
          title={tr(
            {
              one: "{count} invitation not sent",
              other: "{count} invitations not sent",
            },
            { count: failed.length },
          )}
        >
          {tr("{organization} is ready.", { organization: organization.name })}{" "}
          {sent > 0 && (
            <>
              {tr("{sent} of {count} invitations were sent.", {
                sent,
                count: invited.results.length,
              })}{" "}
            </>
          )}
          {tr("Retry the rest or invite them later from settings.")}
        </OnboardingHeading>
        <ul className="mb-8 divide-y rounded-xl border">
          {failed.map((r) => (
            <li key={r.recipient} className="px-4 py-3 text-sm">
              <p className="font-medium break-all">{r.recipient}</p>
              <p className="mt-0.5 text-xs text-destructive">{r.error}</p>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-3">
          <Button variant="ghost" size="lg" disabled={busy} onClick={finish}>
            {tr("Continue without them")}
          </Button>
          <Button size="lg" disabled={busy} onClick={() => void retryInvites()}>
            {busy ? tr("Sending…") : tr("Retry")}
          </Button>
        </div>
      </OnboardingFrame>
    );
  }
  const last = position === flow.length - 1;
  const page = (
    <OnboardingFrame
      title={tr("Set up {organization} · Lictory", {
        organization: organization.name,
      })}
      stage={position}
      labels={draft.named ? setupLabels : stepLabels}
    >
      <form
        ref={container}
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.step === steps.parts) void chooseParts();
          else if (last) {
            if (setupValid || uncertain) void submit();
          } else if (valid[draft.step as keyof typeof valid]) go(1);
        }}
      >
        <fieldset disabled={busy || uncertain} className="min-w-0">
          <Steps step={draft.step} direction={direction}>
            {draft.step === steps.parts && (
              <>
                <OnboardingHeading
                  id={PARTS_HEADING}
                  title={tr("What will you use Lictory for?")}
                >
                  {tr("You can change this later in settings.")}
                </OnboardingHeading>
                <PartChoice
                  labelledBy={PARTS_HEADING}
                  value={parts}
                  onChange={(next) => update({ parts: next })}
                />
              </>
            )}
            {draft.step === steps.project && (
              <>
                <OnboardingHeading title={tr("Your first project")} />
                <ProjectFields
                  name={draft.name}
                  projectKey={effectiveKey}
                  onName={(name) => update({ name })}
                  onKey={(key) => update({ key, keyTouched: true })}
                  visibility={draft.visibility}
                  onVisibility={(visibility) => update({ visibility })}
                />
              </>
            )}
            {draft.step === steps.people && (
              <>
                <OnboardingHeading
                  title={tr("Invite people to {organization}", {
                    organization: organization.name,
                  })}
                />
                <Invites
                  value={draft.invites}
                  // A discipline is Work & Spaces' word: people who only
                  // give agents tasks get the one that lets them.
                  disciplines={parts.work ? draft.inviteDisciplines : undefined}
                  project={draft.name.trim() || tr("the project")}
                  onChange={(invites) => update({ invites })}
                  onDiscipline={(recipient, discipline) =>
                    update({
                      inviteDisciplines: {
                        ...draft.inviteDisciplines,
                        [recipient]: discipline,
                      },
                    })
                  }
                />
              </>
            )}
          </Steps>
        </fieldset>
        <AnimatePresence initial={false}>
          {(uncertain || error) && (
            <motion.p
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              role={error ? "alert" : "status"}
              className={
                error
                  ? "mt-6 text-sm text-destructive"
                  : "mt-6 text-sm text-muted-foreground"
              }
            >
              {error ??
                tr(
                  "Your setup may already be saved. Confirm to finish safely.",
                )}
            </motion.p>
          )}
        </AnimatePresence>
        <div className="mt-10 flex items-center justify-between gap-3">
          {position > 0 ? (
            <Button
              variant="ghost"
              size="lg"
              className="-ml-3"
              disabled={busy || uncertain}
              onClick={() => go(-1)}
            >
              <ArrowLeft className="size-4" />
              {tr("Back")}
            </Button>
          ) : (
            <span />
          )}
          <Button
            type="submit"
            size="lg"
            disabled={
              busy ||
              (!uncertain &&
                (last ? !setupValid : !valid[draft.step as keyof typeof valid]))
            }
          >
            {busy
              ? draft.step === steps.parts
                ? tr("Saving…")
                : tr("Setting up…")
              : uncertain
                ? tr("Confirm setup")
                : last
                  ? draft.invites.length
                    ? tr("Invite {count} and finish", {
                        count: draft.invites.length,
                      })
                    : tr("Skip and finish")
                  : tr("Continue")}
            {!busy && <ArrowRight className="size-4" />}
          </Button>
        </div>
      </form>
    </OnboardingFrame>
  );
  return page;
}

const PARTS_HEADING = "setup-parts";

function Invites({
  value,
  disciplines,
  project,
  onChange,
  onDiscipline,
}: {
  value: string[];
  disciplines: Record<string, InviteDiscipline> | undefined;
  project: string;
  onChange: (value: string[]) => void;
  onDiscipline: (recipient: string, discipline: InviteDiscipline) => void;
}) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const add = () => {
    const parts = text.split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) return;
    const parsed = parts.map(parseRecipient);
    const bad = parts.filter((_, i) => !parsed[i]);
    const next = [
      ...value,
      ...parsed.filter((r): r is string => r !== undefined),
    ];
    onChange([...new Set(next)].slice(0, 50));
    setText(bad.join(" "));
    setProblem(
      bad.length
        ? tr("Not an email or handle: {value}", { value: bad.join(", ") })
        : undefined,
    );
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "," || (e.key === " " && text.trim())) {
      if (!text.trim()) return;
      e.preventDefault();
      add();
    } else if (e.key === "Backspace" && !text && value.length)
      onChange(value.slice(0, -1));
  };
  return (
    <div>
      <label htmlFor="invite" className="mb-2 block text-sm font-medium">
        {tr("Emails or handles")}
      </label>
      <div className="flex gap-2">
        <Input
          id="invite"
          value={text}
          autoComplete="off"
          placeholder={tr("e.g. ana@company.com, @lee")}
          aria-invalid={problem ? true : undefined}
          aria-describedby="invite-problem"
          onChange={(e) => {
            setText(e.target.value);
            setProblem(undefined);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => text.trim() && add()}
        />
        <Button
          type="button"
          variant="secondary"
          size="lg"
          disabled={!text.trim()}
          onClick={add}
        >
          {tr("Add")}
        </Button>
      </div>
      <p
        id="invite-problem"
        aria-live="polite"
        className="mt-2 min-h-4 text-xs text-destructive"
      >
        {problem}
      </p>
      <ul aria-label={tr("People to invite")} className="mt-2 divide-y">
        <AnimatePresence initial={false}>
          {value.map((r) => (
            <motion.li
              key={r}
              layout
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-sm"
            >
              {/* The whole address, wrapped if it must: who is invited is
                  the thing to confirm. On a phone the controls move under
                  it. */}
              <span className="min-w-0 flex-1 basis-40 wrap-anywhere">{r}</span>
              {disciplines && (
                <DropdownSelect
                  size="sm"
                  className="w-36 shrink-0"
                  aria-label={tr("Discipline for {person}", { person: r })}
                  value={disciplines[r] ?? defaultInviteDiscipline}
                  onValueChange={(next) =>
                    onDiscipline(
                      r,
                      inviteDisciplineNames.find((d) => d === next) ?? "",
                    )
                  }
                >
                  {inviteDisciplineNames.map((d) => (
                    <DropdownSelectOption key={d} value={d}>
                      {d}
                    </DropdownSelectOption>
                  ))}
                  <DropdownSelectOption value="">
                    {tr("No discipline")}
                  </DropdownSelectOption>
                </DropdownSelect>
              )}
              <button
                type="button"
                aria-label={tr("Remove {name}", { name: r })}
                onClick={() => onChange(value.filter((v) => v !== r))}
                className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-4" />
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {value.length > 0 && (
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          {disciplines
            ? tr("They join {project} in the discipline you choose.", {
                project,
              })
            : tr("They join {project}.", { project })}
        </p>
      )}
    </div>
  );
}
