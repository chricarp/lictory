import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { LoadingState } from "@lictory/ui/spinner";
import { useCallback, useEffect, useState } from "react";
import { ChevronDown, CircleAlert, RotateCcw } from "lucide-react";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { Popover, Picker } from "@lictory/ui/popover";
import { Switch } from "@lictory/ui/switch";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useEmailAvailable } from "@lictory/platform/lib/session";
import { paths } from "@lictory/core/lib/paths";
import {
  categoryLabels,
  notificationKinds,
  resolveChannels,
  type NotificationKind,
  type PreferenceRule,
  type PreferenceScope,
} from "@lictory/core/notifications/catalog";
import {
  categoriesInUse,
  kindsInUse,
} from "@lictory/platform/components/notifications/in-use";
import {
  notificationRequest,
  type PreferencesResponse,
} from "@lictory/platform/components/notifications/client";
import { tr, trc, errorText } from "@lictory/core/i18n/text";

type Scope = { scope: PreferenceScope; scopeId: string };
type Rule =
  | { kind: NotificationKind; inApp: boolean; email: boolean }
  | {
      kind: NotificationKind;
      reset: true;
    };

// Preferences are layered so a person can say "email me about reviews
// everywhere, but mute the Mobile team" without configuring every project.
export function NotificationSettings() {
  const { organization, projects, delivery } = useWorkspace();
  const emailAvailable = useEmailAvailable();
  const kinds = kindsInUse(organization.parts);
  const [rules, setRules] = useState<PreferenceRule[] | null>(null);
  const [scope, setScope] = useState<Scope>({
    scope: "organization",
    scopeId: organization.id,
  });
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const load = useCallback(
    () =>
      notificationRequest<PreferencesResponse>({
        action: "preferences",
        organizationId: organization.id,
      }).then(
        (r) => setRules(r.rules),
        (e: unknown) => setError(errorText(e, tr("Try again."))),
      ),
    [organization.id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const teams = [...delivery.teams.values()].filter((t) => !t.archivedAt);
  const scopeOptions = [
    {
      value: `organization:${organization.id}`,
      label: organization.name,
      hint: tr("Everywhere"),
    },
    ...projects.map((p) => ({
      value: `project:${p.id}`,
      label: p.name,
      hint: tr("Project {key}", { key: p.key }),
    })),
    ...(organization.parts.work ? teams : []).map((t) => {
      const key = projects.find((p) => p.id === t.projectId)?.key;
      return {
        value: `team:${t.id}`,
        label: key ? `${t.name} · ${key}` : t.name,
        hint: key ? tr("Team in {key}", { key }) : tr("Team"),
      };
    }),
  ];
  const scopeLabel =
    scopeOptions.find((o) => o.value === `${scope.scope}:${scope.scopeId}`)
      ?.label ?? organization.name;
  const context =
    scope.scope === "organization"
      ? { organizationId: organization.id }
      : scope.scope === "project"
        ? { organizationId: organization.id, projectId: scope.scopeId }
        : { organizationId: organization.id, teamId: scope.scopeId };
  const own = (kind: NotificationKind) =>
    rules?.find(
      (r) =>
        r.kind === kind &&
        r.scope === scope.scope &&
        r.scopeId === scope.scopeId,
    );
  // What applies here when nothing is set at this scope.
  const inherited = (kind: NotificationKind) => {
    const org = rules?.find(
      (r) =>
        r.kind === kind &&
        r.scope === "organization" &&
        r.scopeId === organization.id,
    );
    return scope.scope !== "organization" && org
      ? { source: "organization" as const, ...org }
      : { source: "default" as const, ...notificationKinds[kind] };
  };

  const save = async (next: Rule[]) => {
    if (!rules) return;
    setSaving(true);
    setError(undefined);
    // Optimistic: apply locally, then take the server's answer.
    setRules([
      ...rules.filter(
        (r) =>
          !(
            r.scope === scope.scope &&
            r.scopeId === scope.scopeId &&
            next.some((n) => n.kind === r.kind)
          ),
      ),
      ...next.flatMap((n) =>
        "reset" in n ? [] : [{ ...scope, ...n, email: n.inApp && n.email }],
      ),
    ]);
    try {
      const r = await notificationRequest<PreferencesResponse>({
        action: "setPreferences",
        organizationId: organization.id,
        ...scope,
        rules: next,
      });
      setRules(r.rules);
    } catch (e) {
      setError(errorText(e, tr("Try again.")));
      void load();
    } finally {
      setSaving(false);
    }
  };
  const resetScope = async () => {
    setSaving(true);
    try {
      await notificationRequest({
        action: "resetScope",
        organizationId: organization.id,
        ...scope,
      });
      await load();
    } catch (e) {
      setError(errorText(e, tr("Try again.")));
    } finally {
      setSaving(false);
    }
  };
  const setAll = (
    patch: (c: { inApp: boolean; email: boolean }) => {
      inApp: boolean;
      email: boolean;
    },
  ) =>
    void save(
      kinds.map((kind) => ({
        kind,
        ...patch(resolveChannels(rules ?? [], kind, context)),
      })),
    );
  const hasOwn = rules?.some(
    (r) => r.scope === scope.scope && r.scopeId === scope.scopeId,
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={tr("Notification settings")}
        breadcrumbs={[
          { label: tr("Inbox"), href: paths.inbox(organization.slug) },
        ]}
        actions={
          saving && (
            <span className="text-xs text-muted-foreground">
              {tr("Saving…")}
            </span>
          )
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] text-muted-foreground">
                {tr("Settings for")}
              </span>
              <Popover
                width={260}
                trigger={(props) => (
                  <button
                    {...props}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-card px-2.5 text-[13px] font-medium hover:bg-muted"
                  >
                    {scopeLabel}
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  </button>
                )}
              >
                <Picker
                  title={tr("Apply to")}
                  options={scopeOptions}
                  value={`${scope.scope}:${scope.scopeId}`}
                  onSelect={(v) => {
                    const [s, id] = v.split(":") as [PreferenceScope, string];
                    setScope({ scope: s, scopeId: id });
                  }}
                />
              </Popover>
              <div className="ml-auto flex flex-wrap items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!rules}
                  onClick={() => setAll((c) => ({ ...c, email: false }))}
                >
                  {tr("No email")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!rules}
                  onClick={() => setAll(() => ({ inApp: false, email: false }))}
                >
                  {tr("Turn all off")}
                </Button>
                {hasOwn && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void resetScope()}
                  >
                    <RotateCcw className="size-3.5" />
                    {scope.scope === "organization"
                      ? tr("Reset to defaults")
                      : tr("Use organization settings")}
                  </Button>
                )}
              </div>
            </div>
            <p className="text-[13px] leading-5 text-muted-foreground">
              {scope.scope === "organization"
                ? organization.parts.work
                  ? tr("Projects and teams can override these.")
                  : tr("Projects can override these.")
                : scope.scope === "project"
                  ? tr(
                      "Overrides your {organization} settings for this project.",
                      { organization: organization.name },
                    )
                  : tr(
                      "Overrides your project and {organization} settings for this team.",
                      { organization: organization.name },
                    )}
              {!emailAvailable && (
                <>
                  {" "}
                  {tr(
                    "Email isn’t set up on this server yet; email choices apply once it is.",
                  )}
                </>
              )}
            </p>
          </div>
          {error && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-md bg-red-500/5 px-3 py-2 text-xs text-red-700 dark:text-red-400"
            >
              <CircleAlert className="size-3.5" /> {error}
            </p>
          )}
          {!rules ? (
            <LoadingState label={tr("Loading notification settings")} />
          ) : (
            categoriesInUse(organization.parts).map((category) => (
              <section
                key={category}
                aria-labelledby={`category-${category}`}
                className="rounded-xl bg-card shadow-(--shadow-border)"
              >
                <div className="flex items-center gap-3 border-b px-4 py-2.5">
                  <h2
                    id={`category-${category}`}
                    className="flex-1 text-[13px] font-semibold"
                  >
                    {tr(categoryLabels[category])}
                  </h2>
                </div>
                <ul className="divide-y">
                  {kinds
                    .filter((k) => notificationKinds[k].category === category)
                    .map((kind) => {
                      const def = notificationKinds[kind];
                      const mine = own(kind);
                      const effective = mine ?? inherited(kind);
                      const origin = mine
                        ? null
                        : inherited(kind).source === "organization"
                          ? tr("From organization settings")
                          : tr("Default");
                      const set = (inApp: boolean, email: boolean) =>
                        void save([{ kind, inApp, email }]);
                      return (
                        <li
                          key={kind}
                          className="flex items-center gap-3 px-4 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="flex items-center gap-2 text-[13px] font-medium">
                              {trc("noun", def.label)}
                              {origin ? (
                                <span className="text-[11px] font-normal text-muted-foreground">
                                  {origin}
                                </span>
                              ) : (
                                <button
                                  onClick={() =>
                                    void save([{ kind, reset: true }])
                                  }
                                  className="text-[11px] font-normal text-primary hover:underline"
                                >
                                  {tr("Reset")}
                                </button>
                              )}
                            </p>
                            <p className="text-xs leading-5 text-muted-foreground">
                              {tr(def.description)}
                            </p>
                            {effective.inApp && (
                              <label className="mt-1 flex min-h-5.5 w-fit items-start gap-1.5 text-xs text-muted-foreground">
                                <Checkbox
                                  className="mt-px size-3.5"
                                  checked={effective.email}
                                  onCheckedChange={(checked) =>
                                    set(true, checked === true)
                                  }
                                />
                                {tr("Also send an email")}
                              </label>
                            )}
                          </div>
                          <Switch
                            aria-label={trc("noun", def.label)}
                            checked={effective.inApp}
                            onCheckedChange={(on) =>
                              set(on, on && effective.email)
                            }
                          />
                        </li>
                      );
                    })}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
