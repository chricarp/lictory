import { useEffect, useState } from "react";
import { Bot, CircleAlert, History } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  autonomyLevelMeta,
  autopilotRequirementLabels,
  autopilotRequirements,
  maxConcurrentSessionsLimit,
  type AutonomyLevel,
  type AutonomyPolicyInput,
  type AutopilotRequirement,
} from "@lictory/core/claims/contracts";
import { relativeTime, type Project } from "@lictory/core/lib/work-items";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { LoadingState } from "@lictory/ui/spinner";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useChannels } from "@lictory/platform/components/channels/store";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { AgentActor } from "@lictory/platform/components/identity/actor";
import {
  InlineError,
  LearnMore,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  Choice,
  Field,
} from "@lictory/platform/components/settings/project-shared";
import { errorText, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

type Agent = {
  id: string;
  name: string;
  ownerId: string;
  dispatchable: boolean;
  projectIds: string[] | null;
};
type Loaded = {
  policy: AutonomyPolicyInput;
  version: number;
  updatedById: string | null;
  updatedAt: string | null;
  agents: Agent[];
  claimsInFlight: number;
  waiting: number;
  history: {
    at: string;
    actorId: string;
    level: AutonomyLevel | null;
    previousLevel: AutonomyLevel | null;
    previous: (AutonomyPolicyInput & { version?: number }) | null;
  }[];
};

const order: AutonomyLevel[] = ["assist", "build", "autopilot"];

// How much the factory does by itself in this project. A governance
// decision: drafted here, saved explicitly, audited, and reversible from its
// history. Lowering it releases nothing.
export function ProjectAutonomy({
  project,
  canEdit,
}: {
  project: Project;
  canEdit: boolean;
}) {
  const { organization, memberName } = useWorkspace();
  const channels = useChannels();
  // Channels people in the project can follow: public ones, and private
  // ones I am in (the server checks the same).
  const reportable = channels.list.filter(
    (c) =>
      c.kind !== "direct" &&
      !c.archivedAt &&
      (c.kind === "public" || Boolean(c.member)),
  );
  const [loaded, setLoaded] = useState<Loaded>();
  const [draft, setDraft] = useState<AutonomyPolicyInput>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    callCapability<Loaded>("getAutonomyPolicy", {
      organizationId: organization.id,
      projectId: project.id,
    })
      .then((result) => {
        if (!current) return;
        setLoaded(result);
        setDraft(result.policy);
      })
      .catch(
        (e: unknown) =>
          current && setError(errorText(e, tr("The policy did not load."))),
      );
    return () => {
      current = false;
    };
  }, [organization.id, project.id, version]);
  const sample = useCodeHosts().repositories.some(
    (r) => r.provider === "lictory" && r.projectIds.includes(project.id),
  );
  if (sample)
    return (
      <p className="text-sm text-muted-foreground">
        {tr("Only a person can start a task in the sample project.")}
      </p>
    );
  if (!loaded || !draft)
    return error ? (
      <InlineError>{error}</InlineError>
    ) : (
      <LoadingState label={tr("Loading the autonomy policy")} />
    );
  const eligible = loaded.agents.filter(
    (a) => !a.projectIds || a.projectIds.includes(project.id),
  );
  const runners = eligible.filter((a) => a.dispatchable);
  const changed = JSON.stringify(draft) !== JSON.stringify(loaded.policy);
  const lowering =
    order.indexOf(draft.level) < order.indexOf(loaded.policy.level);
  const set = (patch: Partial<AutonomyPolicyInput>) =>
    setDraft((d) => (d ? { ...d, ...patch } : d));
  const save = async (policy = draft) => {
    setSaving(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await callCapability<{
        level: AutonomyLevel;
        claimsInFlight: number;
      }>("setAutonomyPolicy", {
        organizationId: organization.id,
        projectId: project.id,
        policy,
        expectedVersion: loaded.version,
      });
      setNotice(
        [
          tr("Saved: {level}.", {
            level: tr(autonomyLevelMeta[result.level].label),
          }),
          result.claimsInFlight && lowering
            ? tr(
                {
                  one: "{count} claim in flight continue.",
                  other: "{count} claims in flight continue.",
                },
                { count: result.claimsInFlight },
              )
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      setVersion((v) => v + 1);
    } catch (e) {
      setError(errorText(e, tr("The policy was not saved.")));
    } finally {
      setSaving(false);
    }
  };
  const agentName = (id: string | null) =>
    loaded.agents.find((a) => a.id === id)?.name ?? tr("an agent");
  return (
    <div className="space-y-4">
      <SettingsSection
        id="autonomy"
        icon={<Bot />}
        title={tr("Autonomy")}
        description={<LearnMore page="autonomy" />}
        footer={
          loaded.updatedAt && loaded.updatedById
            ? tr("Version {version}, set by {name} {time}", {
                version: loaded.version,
                name: memberName(loaded.updatedById),
                time: relativeTime(loaded.updatedAt),
              })
            : tr("Never changed: Assist is the default.")
        }
      >
        <SettingsBody className="space-y-5">
          <Field label={tr("Level")}>
            <Choice
              label={tr("Autonomy level")}
              value={draft.level}
              disabled={!canEdit}
              onChange={(level) => set({ level })}
              options={order.map((level) => ({
                value: level,
                label: tr(autonomyLevelMeta[level].label),
                description: tr(autonomyLevelMeta[level].summary),
              }))}
            />
          </Field>
          <Field
            label={tr("Implementer agents")}
            hint={tr("Dispatched in this order")}
          >
            {runners.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">
                {rich(
                  "No coding agent works on this project. <link>Add an agent</link>",
                  {
                    link: (text) => (
                      <Link
                        href={factoryPaths.newAgent(organization.slug)}
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        {text}
                      </Link>
                    ),
                  },
                )}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {runners.map((agent) => (
                  <li key={agent.id}>
                    <label className="flex min-h-6 items-center gap-2 text-[13px]">
                      <Checkbox
                        disabled={!canEdit}
                        checked={draft.implementerAgentIds.includes(agent.id)}
                        onCheckedChange={(checked) =>
                          set({
                            implementerAgentIds: checked
                              ? [...draft.implementerAgentIds, agent.id]
                              : draft.implementerAgentIds.filter(
                                  (id) => id !== agent.id,
                                ),
                          })
                        }
                      />
                      <AgentActor
                        agent={agent}
                        ownerId={agent.ownerId}
                        avatar={false}
                      />
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </Field>
          {/* Labels sit above their fields, so a long name never runs into
          its select. */}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid content-start gap-1.5 text-[13px]">
              <span className="font-medium">{tr("Reviewer agent")}</span>
              <DropdownSelect
                disabled={!canEdit}
                className="w-full"
                aria-label={tr("Reviewer agent")}
                value={draft.reviewerAgentId ?? ""}
                placeholder={tr("None")}
                onValueChange={(value) =>
                  set({ reviewerAgentId: value ? value : null })
                }
              >
                <DropdownSelectOption value="">
                  {tr("None")}
                </DropdownSelectOption>
                {eligible.map((agent) => (
                  <DropdownSelectOption key={agent.id} value={agent.id}>
                    {agent.name}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
              <ColleagueReviewer
                agent={eligible.find((a) => a.id === draft.reviewerAgentId)}
              />
            </label>
            <label className="grid content-start gap-1.5 text-[13px]">
              <span className="font-medium">{tr("Concurrent sessions")}</span>
              <DropdownSelect
                disabled={!canEdit}
                className="w-full"
                aria-label={tr("Concurrent sessions")}
                value={draft.maxConcurrentSessions}
                onValueChange={(value) =>
                  set({ maxConcurrentSessions: Number(value) })
                }
              >
                {Array.from(
                  { length: maxConcurrentSessionsLimit },
                  (_, i) => i + 1,
                ).map((n) => (
                  <DropdownSelectOption key={n} value={n}>
                    {tr(
                      { one: "{count} session", other: "{count} sessions" },
                      { count: n },
                    )}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            </label>
            {organization.parts.work && (
              <label className="grid content-start gap-1.5 text-[13px] sm:col-span-2 sm:max-w-[calc(50%-0.5rem)]">
                <span className="font-medium">{tr("Report to channel")}</span>
                <DropdownSelect
                  disabled={!canEdit}
                  className="w-full"
                  aria-label={tr("Report to channel")}
                  value={draft.reportingChannelId ?? ""}
                  placeholder={tr("None")}
                  onValueChange={(value) =>
                    set({ reportingChannelId: value ? value : null })
                  }
                >
                  <DropdownSelectOption value="">
                    {tr("None")}
                  </DropdownSelectOption>
                  {reportable.map((channel) => (
                    <DropdownSelectOption key={channel.id} value={channel.id}>
                      #{channel.name}
                    </DropdownSelectOption>
                  ))}
                </DropdownSelect>
                <span className="text-xs text-muted-foreground">
                  {tr("Session cards and agents’ questions")}
                </span>
              </label>
            )}
          </div>
          {draft.level === "autopilot" && (
            <Field
              label={tr("Before an automatic merge")}
              hint={tr("On the pull request's head commit")}
            >
              <ul className="space-y-1.5">
                {autopilotRequirements.map((requirement) => (
                  <li key={requirement}>
                    <label className="flex items-center gap-2 text-[13px]">
                      <Checkbox
                        disabled={!canEdit || requirement === "checks_passed"}
                        checked={draft.autopilotRequires.includes(requirement)}
                        onCheckedChange={(checked) =>
                          set({
                            autopilotRequires: checked
                              ? [...draft.autopilotRequires, requirement]
                              : draft.autopilotRequires.filter(
                                  (r): r is AutopilotRequirement =>
                                    r !== requirement,
                                ),
                          })
                        }
                      />
                      {tr(autopilotRequirementLabels[requirement])}
                      {requirement === "checks_passed" && (
                        <span className="text-xs text-muted-foreground">
                          {tr("always; waits until checks are reported")}
                        </span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
              {!draft.autopilotRequires.includes("code_review_approved") && (
                // The one requirement whose absence lets code merge that no
                // person and no agent reviewed: said where it is unchecked.
                <p
                  role="note"
                  className="mt-2 flex items-start gap-1.5 text-xs text-foreground"
                >
                  <CircleAlert
                    aria-hidden
                    className="mt-px size-3.5 shrink-0 text-warning"
                  />
                  <span>
                    {draft.autopilotRequires.includes("definition_of_done")
                      ? tr(
                          "Autopilot merges unreviewed pull requests once CI passes and the Definition of Done passes.",
                        )
                      : tr(
                          "Autopilot merges unreviewed pull requests once CI passes.",
                        )}
                  </span>
                </p>
              )}
              <SilentRepositories projectId={project.id} />
            </Field>
          )}
          {loaded.claimsInFlight > 0 && (
            <p className="text-[13px] text-muted-foreground">
              {rich(
                loaded.waiting
                  ? {
                      one: "{count} claim in flight ({waiting} waiting on people), kept when the level changes. Release them in <link>the agent queue</link>.",
                      other:
                        "{count} claims in flight ({waiting} waiting on people), kept when the level changes. Release them in <link>the agent queue</link>.",
                    }
                  : {
                      one: "{count} claim in flight, kept when the level changes. Release them in <link>the agent queue</link>.",
                      other:
                        "{count} claims in flight, kept when the level changes. Release them in <link>the agent queue</link>.",
                    },
                {
                  count: loaded.claimsInFlight,
                  waiting: loaded.waiting,
                  link: (text) => (
                    <Link
                      href={paths.factoryQueue(organization.slug, project.key)}
                      className="underline underline-offset-2 hover:text-foreground"
                    >
                      {text}
                    </Link>
                  ),
                },
              )}
            </p>
          )}
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={!changed || saving} onClick={() => void save()}>
                {saving ? tr("Saving…") : tr("Save")}
              </Button>
              {changed && (
                <Button variant="ghost" onClick={() => setDraft(loaded.policy)}>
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
      {loaded.history.length > 0 && (
        <SettingsSection
          id="autonomy-history"
          icon={<History />}
          title={tr("History")}
        >
          <ul className="divide-y">
            {loaded.history.map((entry) => (
              <li
                key={entry.at}
                className="flex flex-wrap items-center gap-2 px-5 py-2.5 text-[13px]"
              >
                <span className="min-w-0 flex-1">
                  {entry.level
                    ? rich("{name} set {level}", {
                        name: (
                          <span className="font-medium">
                            {memberName(entry.actorId)}
                          </span>
                        ),
                        level: tr(autonomyLevelMeta[entry.level].label),
                      })
                    : rich("{name} set it", {
                        name: (
                          <span className="font-medium">
                            {memberName(entry.actorId)}
                          </span>
                        ),
                      })}
                  {entry.previousLevel && (
                    <span className="text-muted-foreground">
                      {" "}
                      {tr("(was {level})", {
                        level: tr(autonomyLevelMeta[entry.previousLevel].label),
                      })}
                    </span>
                  )}
                  <span className="text-muted-foreground">
                    {" "}
                    · {relativeTime(entry.at)}
                  </span>
                </span>
                {canEdit && entry.previous && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      const { version, ...previous } = entry.previous!;
                      void version;
                      void save(previous);
                    }}
                  >
                    {entry.previous.reviewerAgentId
                      ? tr("Restore {level} with {agent}", {
                          level: tr(
                            autonomyLevelMeta[entry.previous.level].label,
                          ),
                          agent: agentName(entry.previous.reviewerAgentId),
                        })
                      : tr("Restore {level}", {
                          level: tr(
                            autonomyLevelMeta[entry.previous.level].label,
                          ),
                        })}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </SettingsSection>
      )}
    </div>
  );
}

// A colleague's agent as the reviewer acts for that colleague: its reviews
// are recorded as theirs (via the agent), so the administrator choosing it
// is told to ask them first. Nothing is sent: choosing it asks nobody.
function ColleagueReviewer({
  agent,
}: {
  agent: { name: string; ownerId: string } | undefined;
}) {
  const { userId, memberName } = useWorkspace();
  if (!agent || agent.ownerId === userId) return null;
  const owner = memberName(agent.ownerId);
  return (
    <span role="note" className="flex items-start gap-1.5 text-xs">
      <CircleAlert
        aria-hidden
        className="mt-px size-3.5 shrink-0 text-warning"
      />
      <span>
        {tr(
          "Its reviews are recorded as “{agent} via {person}”. Check with {person} first.",
          { agent: agent.name, person: owner },
        )}
      </span>
    </span>
  );
}

// Autopilot merges only after the code host reports passing checks, so a
// linked repository that never reported a check means it will never merge
// there. Said before the administrator relies on it.
function SilentRepositories({ projectId }: { projectId: string }) {
  const { repositories } = useCodeHosts();
  const linked = repositories.filter((r) => r.projectIds.includes(projectId));
  const silent = linked.filter((r) => r.reportsChecks === false);
  if (linked.length > 0 && silent.length === 0) return null;
  return (
    <p
      role="note"
      className="mt-2 flex items-start gap-1.5 text-xs text-foreground"
    >
      <CircleAlert
        aria-hidden
        className="mt-px size-3.5 shrink-0 text-warning"
      />
      <span>
        {linked.length === 0
          ? tr("No repository is linked to this project.")
          : tr(
              {
                one: "{names} has never reported a CI check, so Autopilot will not merge there.",
                other:
                  "{names} have never reported a CI check, so Autopilot will not merge there.",
              },
              {
                names: silent.map((r) => r.fullName).join(", "),
                count: silent.length,
              },
            )}
      </span>
    </p>
  );
}
