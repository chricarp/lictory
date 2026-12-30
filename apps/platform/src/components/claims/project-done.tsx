import { useState } from "react";
import { ListChecks, Plus, Trash2 } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  doneCheckLabel,
  type DoneCheckDefinition,
} from "@lictory/core/claims/contracts";
import { relativeTime, type Project } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { Input } from "@lictory/ui/input";
import { Switch } from "@lictory/ui/switch";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { Field } from "@lictory/platform/components/settings/project-shared";
import { useDefinitionOfDone } from "@lictory/platform/components/claims/claims";
import { errorText, msg, tr } from "@lictory/core/i18n/text";

const codeChecks = [
  {
    kind: "pull_request_merged",
    hint: msg("Linked when they name the item's key"),
  },
  {
    kind: "checks_passed",
    hint: msg("The checks the code host marks required"),
  },
  {
    kind: "code_review_approved",
    hint: msg("The reviewer agent when set, otherwise any reviewer"),
  },
] as const;

type Acceptance = Extract<DoneCheckDefinition, { kind: "acceptance_verified" }>;

// The delivery twin of the Definition of Ready: what must be true before
// work is Done. Done then follows from evidence; nobody, and no agent's
// report, has to set it.
export function ProjectDefinitionOfDone({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { organization, directory, memberName } = useWorkspace();
  const { stored, checks } = useDefinitionOfDone(project.id);
  // Null until edited: an untouched editor shows the stored definition,
  // including one another administrator just saved.
  const [edited, setEdited] = useState<DoneCheckDefinition[] | null>(null);
  const draft = edited ?? checks;
  const setDraft = (
    next: (current: DoneCheckDefinition[]) => DoneCheckDefinition[],
  ) => setEdited(next(draft));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const storedJson = JSON.stringify(checks);
  const disciplines = directory.disciplines.filter(
    (d) => d.projectId === project.id && !d.archivedAt,
  );
  const changed = JSON.stringify(draft) !== storedJson;
  const has = (kind: string) => draft.some((c) => c.kind === kind);
  const toggle = (kind: (typeof codeChecks)[number]["kind"], on: boolean) =>
    setDraft((d) =>
      on ? [...d, { id: kind, kind }] : d.filter((c) => c.kind !== kind),
    );
  const acceptance = draft.filter(
    (c): c is Acceptance => c.kind === "acceptance_verified",
  );
  const updateAcceptance = (id: string, patch: Partial<Acceptance>) =>
    setDraft((d) =>
      d.map((c) =>
        c.id === id && c.kind === "acceptance_verified"
          ? { ...c, ...patch }
          : c,
      ),
    );
  const save = async () => {
    setSaving(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await callCapability<{ completed: number }>(
        "setDefinitionOfDone",
        {
          organizationId: organization.id,
          projectId: project.id,
          checks: draft,
          expectedVersion: stored?.version ?? 0,
        },
      );
      setNotice(
        result.completed
          ? tr(
              {
                one: "Saved. {count} item now passes and moved to Done.",
                other: "Saved. {count} items now pass and moved to Done.",
              },
              { count: result.completed },
            )
          : tr("Saved."),
      );
      setEdited(null);
    } catch (e) {
      setError(errorText(e, tr("The definition was not saved.")));
    } finally {
      setSaving(false);
    }
  };
  return (
    <SettingsSection
      id="done"
      icon={<ListChecks />}
      title={tr("Definition of Done")}
      description={tr("Passing every check moves the item to Done.")}
      footer={
        stored
          ? tr("Version {version}, set by {name} {time}", {
              version: stored.version,
              name: memberName(stored.updatedById),
              time: relativeTime(stored.updatedAt),
            })
          : tr("Lictory's defaults: a merged pull request with passing checks.")
      }
    >
      <SettingsBody className="space-y-5">
        <Field label={tr("From the code host")}>
          <ul className="space-y-2">
            {codeChecks.map(({ kind, hint }) => (
              <li key={kind} className="flex items-start gap-3">
                <Switch
                  size="sm"
                  aria-label={doneCheckLabel({ id: kind, kind })}
                  disabled={!canEdit}
                  checked={has(kind)}
                  onCheckedChange={(on) => toggle(kind, on)}
                  className="mt-0.5"
                />
                <div className="text-[13px]">
                  <p className="font-medium">
                    {doneCheckLabel({ id: kind, kind })}
                  </p>
                  <p className="text-xs text-muted-foreground">{tr(hint)}</p>
                </div>
              </li>
            ))}
          </ul>
        </Field>
        {(organization.parts.work || acceptance.length > 0) && (
          <Field
            label={tr("Confirmed by people")}
            hint={
              organization.parts.work
                ? tr(
                    "Signed off by the chosen disciplines (any, when none is chosen), per accepted revision",
                  )
                : tr(
                    "Existing sign-offs still apply. Only the original reviewers can sign off.",
                  )
            }
          >
            <ul className="space-y-3">
              {acceptance.map((check) => (
                <li
                  key={check.id}
                  className="space-y-2 rounded-lg border bg-card p-3"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label={tr("Sign-off name")}
                      disabled={!canEdit}
                      value={check.label}
                      maxLength={120}
                      onChange={(e) =>
                        updateAcceptance(check.id, { label: e.target.value })
                      }
                      className="h-8 flex-1 text-[13px]"
                    />
                    {canEdit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={tr("Remove “{name}”", {
                          name: check.label,
                        })}
                        onClick={() =>
                          setDraft((d) => d.filter((c) => c.id !== check.id))
                        }
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    )}
                  </div>
                  {organization.parts.work && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                      {disciplines.map((d) => (
                        <label
                          key={d.id}
                          className="flex items-center gap-1.5 text-[13px]"
                        >
                          <Checkbox
                            disabled={!canEdit}
                            checked={check.disciplineIds.includes(d.id)}
                            onCheckedChange={(on) =>
                              updateAcceptance(check.id, {
                                disciplineIds: on
                                  ? [...check.disciplineIds, d.id]
                                  : check.disciplineIds.filter(
                                      (x) => x !== d.id,
                                    ),
                              })
                            }
                          />
                          {d.name}
                        </label>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {organization.parts.work && canEdit && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setDraft((d) => [
                    ...d,
                    {
                      id: `acceptance-${crypto.randomUUID().slice(0, 8)}`,
                      kind: "acceptance_verified",
                      label: "Acceptance criteria verified",
                      disciplineIds: disciplines
                        .filter((x) => x.name === "QA")
                        .map((x) => x.id),
                    },
                  ])
                }
              >
                <Plus className="size-3.5" aria-hidden />
                {tr("Add sign-off")}
              </Button>
            )}
          </Field>
        )}
        {draft.length === 0 && (
          <p className="text-[13px] text-muted-foreground">
            {tr("No checks: people move work to Done by hand.")}
          </p>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!changed || saving} onClick={() => void save()}>
              {saving ? tr("Saving…") : tr("Save")}
            </Button>
            {changed && (
              <Button variant="ghost" onClick={() => setEdited(null)}>
                {tr("Discard changes")}
              </Button>
            )}
            {notice && (
              <p role="status" className="text-[13px] text-muted-foreground">
                {notice}
              </p>
            )}
          </div>
        )}
        <InlineError>{error}</InlineError>
      </SettingsBody>
    </SettingsSection>
  );
}
