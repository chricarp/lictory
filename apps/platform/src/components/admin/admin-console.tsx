import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  Activity,
  ArrowLeft,
  Building2,
  CircleAlert,
  KeyRound,
  Mail,
  ShieldUser,
  Sparkles,
  UserPlus,
  Users,
} from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { formValue } from "@lictory/core/lib/utils";
import {
  normalizeOrganizationHandle,
  suggestOrganizationHandle,
} from "@lictory/core/lib/organization-handles";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input } from "@lictory/ui/input";
import { Avatar, Badge } from "@lictory/ui/primitives";
import { SettingsSectionSkeleton } from "@lictory/ui/skeleton";
import { MissingState } from "@lictory/ui/status-page";
import { Link } from "@lictory/platform/lib/navigation";
import { useSessionUser } from "@lictory/platform/lib/session";
import {
  InlineError,
  SettingsBody,
  SettingsLayout,
  SettingsList,
  SettingsSection,
  type SettingsNavItem,
} from "@lictory/platform/components/workspace/settings-section";
import { AiSettings } from "@lictory/platform/components/admin/ai-settings";
import {
  adminRequest,
  date,
  dateTime,
  signUpModeWords,
  useAdminResource,
  type ActivityPage,
  type AdminOrganization,
  type AdminUser,
  type Overview,
  type UserPage,
} from "@lictory/platform/components/admin/admin-api";
import { msg, tr, trc, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// The admin console: one installation's accounts, instance administrators,
// organizations and access policy, for instance administrators. Instance
// administrators manage the installation; they see no organization's work
// unless they are a member of it. See docs/internals/instance-administration.md.

const sections = [
  { id: "overview", label: msg("Overview") },
  { id: "people", label: msg("People") },
  { id: "organizations", label: msg("Organizations") },
  { id: "ai", label: msg("AI providers") },
  { id: "activity", label: msg("Activity") },
] as const;
type Section = (typeof sections)[number]["id"];

const fieldClass = "mt-1.5 h-9 rounded-lg text-sm";
const roles = [
  { value: "member", label: msg("Member") },
  { value: "admin", label: msg("Administrator") },
  { value: "owner", label: msg("Owner") },
] as const;
type Role = (typeof roles)[number]["value"];
// A role after the organization's name: "Acme (owner)".
const roleWord = (role: string) =>
  role === "owner"
    ? tr("owner")
    : role === "admin"
      ? tr("admin")
      : role === "member"
        ? tr("member")
        : role;

const message = (e: unknown) =>
  e instanceof Error ? e.message : tr("Something went wrong. Try again.");

export function AdminConsoleLayout({ children }: { children: ReactNode }) {
  const user = useSessionUser();
  if (!user.instanceAdmin)
    return (
      <MissingState
        illustration="recovery"
        icon={ShieldUser}
        title={tr("The admin console is for instance administrators")}
        action={
          <Button render={<Link href="/" />}>{tr("Back to Lictory")}</Button>
        }
      >
        {tr("Ask an instance administrator for access.")}
      </MissingState>
    );
  const nav: SettingsNavItem[] = sections.map((s) => ({
    ...s,
    label: tr(s.label),
    group: tr("Installation"),
    href: paths.admin(s.id === "overview" ? undefined : s.id),
  }));
  // Outside the workspace shell, so the console is its own main landmark.
  return (
    <main className="h-dvh">
      <SettingsLayout
        title={tr("Admin console")}
        subtitle={window.location.host}
        nav={nav}
      >
        <Link
          href="/"
          className="-mt-2 -ml-2 inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" strokeWidth={1.75} />
          {tr("Back to Lictory")}
        </Link>
        {children}
      </SettingsLayout>
    </main>
  );
}

export function AdminSection({ section }: { section?: string }) {
  const active: Section =
    sections.find((s) => s.id === section)?.id ?? "overview";
  return (
    <>
      {active === "overview" && <AdminOverview />}
      {active === "people" && <People />}
      {active === "organizations" && <Organizations />}
      {active === "ai" && <AiSettings />}
      {active === "activity" && <ActivityLog />}
    </>
  );
}

function LoadFailure({ error, retry }: { error: string; retry: () => void }) {
  return (
    <MissingState
      illustration="recovery"
      icon={CircleAlert}
      tone="danger"
      title={tr("This page could not be loaded")}
      action={<Button onClick={retry}>{tr("Try again")}</Button>}
    >
      {error}
    </MissingState>
  );
}

// ------------------------------------------------------------------ overview

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: number;
  hint?: string;
}) {
  return (
    <div className="rounded-xl bg-card px-4 py-3 shadow-(--shadow-border)">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function PolicyRow({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail?: string;
}) {
  return (
    <div className="grid gap-1 px-5 py-3 text-[13px] sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-4">
      <p className="text-muted-foreground">{label}</p>
      <div>
        <p className="font-medium">{value}</p>
        {detail && (
          <p className="mt-0.5 leading-5 text-muted-foreground">{detail}</p>
        )}
      </div>
    </div>
  );
}

function AdminOverview() {
  const { data, error, reload } = useAdminResource<Overview>("/overview");
  if (error && !data) return <LoadFailure error={error} retry={reload} />;
  if (!data) return <SettingsSectionSkeleton />;
  const mode = signUpModeWords[data.policy.signUpMode];
  const notices: ReactNode[] = [];
  if (data.policy.signUpMode === "open")
    notices.push(
      tr(
        "Anyone who can reach this server can create an account. Unless it is private, switch to invitations: sudo lictory install --signup-mode invite",
      ),
    );
  if (!data.email)
    notices.push(
      tr(
        "No outbound email: invitations, verification and password reset links are not delivered. Create accounts with a password here, or configure email: sudo lictory install --email smtp",
      ),
    );
  if (data.counts.administrators < 2)
    notices.push(
      tr("Only one instance administrator. Make a second one as a fallback."),
    );
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label={tr("Accounts")}
          value={data.counts.users - data.counts.deactivated}
          hint={
            data.counts.deactivated
              ? tr(
                  { one: "{count} deactivated", other: "{count} deactivated" },
                  { count: data.counts.deactivated },
                )
              : undefined
          }
        />
        <Stat
          label={tr("Instance administrators")}
          value={data.counts.administrators}
        />
        <Stat label={tr("Organizations")} value={data.counts.organizations} />
        <Stat
          label={tr("Pending invitations")}
          value={data.counts.pendingInvitations}
        />
      </div>
      {notices.length > 0 && (
        <div className="space-y-2" role="status">
          {notices.map((notice, i) => (
            <p
              key={i}
              className="flex gap-2 rounded-lg border border-warning/30 bg-warning/8 px-4 py-3 text-[13px] leading-5"
            >
              <CircleAlert
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-warning"
              />
              {notice}
            </p>
          ))}
        </div>
      )}
      <SettingsSection
        id="policy"
        icon={<KeyRound />}
        title={tr("Access policy")}
        footer={
          <>
            {rich(
              "Set by the server operator (LICTORY_SIGNUP_MODE, LICTORY_ALLOWED_EMAIL_DOMAINS, LICTORY_ORGANIZATION_CREATION). Change it with {command}.",
              {
                command: (
                  <code className="font-mono">sudo lictory install</code>
                ),
              },
            )}
          </>
        }
      >
        <div className="divide-y divide-border">
          <PolicyRow
            label={tr("New accounts")}
            value={tr(mode.title)}
            detail={tr(mode.detail)}
          />
          <PolicyRow
            label={tr("Email domains")}
            value={
              data.policy.allowedEmailDomains.length
                ? data.policy.allowedEmailDomains.join(", ")
                : tr("Any domain")
            }
            detail={
              data.policy.allowedEmailDomains.length
                ? tr("Required for self-service and single sign-on accounts.")
                : undefined
            }
          />
          <PolicyRow
            label={tr("New organizations")}
            value={
              data.policy.organizationCreation === "administrators"
                ? tr("Instance administrators create them")
                : tr("Anyone with an account")
            }
          />
          <PolicyRow
            label={tr("Organization deletion")}
            value={tr(
              {
                one: "{count} day after an owner schedules it",
                other: "{count} days after an owner schedules it",
              },
              { count: data.policy.organizationDeletionGraceDays },
            )}
            detail={tr("Locked meanwhile; owners can cancel.")}
          />
          <PolicyRow
            label={tr("Sign-in")}
            value={[
              data.signIn.password ? tr("Email and password") : null,
              data.signIn.sso
                ? tr("Single sign-on ({provider})", {
                    provider: data.signIn.sso,
                  })
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            detail={
              data.signIn.sso
                ? tr(
                    "Accounts are created on first sign-in when OIDC_AUTO_CREATE_USERS allows it.",
                  )
                : undefined
            }
          />
          <PolicyRow
            label={tr("Outbound email")}
            value={data.email ? tr("Configured") : tr("Not configured")}
            detail={
              data.email
                ? undefined
                : tr(
                    "New people cannot finish a password sign-up. Create their accounts with a password here, or configure SMTP or Resend.",
                  )
            }
          />
        </div>
      </SettingsSection>
      <AiProviderSection ai={data.ai} />
    </>
  );
}

// A summary; the settings are in the AI providers section.
function AiProviderSection({ ai }: { ai: Overview["ai"] }) {
  const line = (d: Overview["ai"]["text"], none: string) =>
    d.state === "configured"
      ? `${
          d.hosting === "self-hosted"
            ? tr("{name} (your own server)", { name: trServer(d.label) })
            : trServer(d.label)
        } · ${d.model || tr("default model")}`
      : d.state === "invalid"
        ? tr("Misconfigured")
        : none;
  return (
    <SettingsSection
      id="ai-provider"
      icon={<Sparkles />}
      title={tr("AI providers")}
      action={
        <Button
          variant="outline"
          size="sm"
          render={<Link href={paths.admin("ai")} />}
        >
          {ai.source === "environment" ? tr("View") : tr("Configure")}
        </Button>
      }
    >
      <div className="divide-y divide-border">
        <PolicyRow
          label={tr("Language model")}
          value={line(ai.text, tr("Not connected"))}
        />
        <PolicyRow
          label={tr("Dictation")}
          value={line(ai.dictation, tr("No dictation"))}
        />
      </div>
    </SettingsSection>
  );
}

// -------------------------------------------------------------------- people

const statuses = [
  { value: "all", label: msg("Everyone") },
  { value: "active", label: msg("Active", "plural") },
  { value: "administrators", label: msg("Administrators") },
  { value: "deactivated", label: msg("Deactivated", "plural") },
] as const;

function useDebounced(value: string, ms = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function People() {
  const me = useSessionUser();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string>();
  // Later pages belong to the first page they continue; a new search or a
  // reload starts over.
  const [later, setLater] = useState<{
    after: UserPage;
    users: AdminUser[];
    nextOffset: number | null;
  }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const search = useDebounced(query);
  const path = `/users?${new URLSearchParams({ query: search, status }).toString()}`;
  const { data, error, reload } = useAdminResource<UserPage>(path);
  const organizations = useAdminResource<{
    organizations: AdminOrganization[];
  }>("/organizations");
  const more = data && later?.after === data ? later.users : [];
  const nextOffset =
    data && later?.after === data
      ? later.nextOffset
      : (data?.nextOffset ?? null);
  const loadMore = async () => {
    if (nextOffset === null || !data) return;
    setLoadingMore(true);
    try {
      const page = await adminRequest<UserPage>(
        `/users?${new URLSearchParams({ query: search, status, offset: String(nextOffset) }).toString()}`,
      );
      setLater({
        after: data,
        users: [...more, ...page.users],
        nextOffset: page.nextOffset,
      });
    } catch {
      // The button stays; the next click tries again.
    } finally {
      setLoadingMore(false);
    }
  };
  const users = [...(data?.users ?? []), ...more];
  return (
    <SettingsSection
      id="people"
      icon={<Users />}
      title={tr("People")}
      description={tr(
        "Deactivating signs a person out and keeps their history.",
      )}
      action={
        <Button size="sm" onClick={() => setCreating((c) => !c)}>
          <UserPlus className="size-3.5" /> {tr("New account")}
        </Button>
      }
    >
      {creating && (
        <CreateAccount
          organizations={organizations.data?.organizations ?? []}
          onCancel={() => setCreating(false)}
          onCreated={(text) => {
            setCreating(false);
            setNotice(text);
            reload();
            organizations.reload();
          }}
        />
      )}
      {notice && (
        <SettingsBody className="py-2.5">
          <p role="status" className="text-[13px] text-success">
            {notice}
          </p>
        </SettingsBody>
      )}
      <SettingsBody className="flex flex-wrap items-end gap-3 border-t border-border py-3">
        <label className="block min-w-56 flex-1 text-[13px] font-medium">
          {tr("Search")}
          <Input
            type="search"
            placeholder={tr("Name, email or handle")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={fieldClass}
          />
        </label>
        <div className="text-[13px] font-medium">
          <span id="people-status-label" className="block">
            {tr("Show")}
          </span>
          <DropdownSelect
            aria-labelledby="people-status-label"
            className="mt-1.5 w-40"
            value={status}
            onValueChange={setStatus}
          >
            {statuses.map((s) => (
              <DropdownSelectOption key={s.value} value={s.value}>
                {trc("plural", s.label)}
              </DropdownSelectOption>
            ))}
          </DropdownSelect>
        </div>
      </SettingsBody>
      <div className="border-t border-border">
        {error && !data ? (
          <SettingsBody>
            <InlineError>{error}</InlineError>
          </SettingsBody>
        ) : !data ? (
          <p className="px-5 py-6 text-center text-[13px] text-muted-foreground">
            {tr("Loading…")}
          </p>
        ) : (
          <SettingsList
            isEmpty={users.length === 0}
            empty={search ? tr("No matches") : tr("No accounts")}
          >
            {users.map((user) => (
              <PersonRow
                key={user.id}
                user={user}
                self={user.id === me.id}
                organizations={organizations.data?.organizations ?? []}
                onChanged={() => {
                  reload();
                  organizations.reload();
                }}
              />
            ))}
          </SettingsList>
        )}
      </div>
      {data && (
        <div className="flex items-center justify-between border-t border-border px-5 py-3 text-xs text-muted-foreground">
          <span>
            {tr(
              { one: "{count} account", other: "{count} accounts" },
              { count: data.total },
            )}
          </span>
          {nextOffset !== null && (
            <Button
              size="sm"
              variant="ghost"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore ? tr("Loading…") : tr("Show more")}
            </Button>
          )}
        </div>
      )}
    </SettingsSection>
  );
}

function OrganizationRolePicker({
  organizations,
  organizationId,
  role,
  onChange,
  allowNone,
  idPrefix,
}: {
  organizations: AdminOrganization[];
  organizationId: string;
  role: Role;
  onChange: (next: { organizationId: string; role: Role }) => void;
  allowNone: boolean;
  idPrefix: string;
}) {
  return (
    <>
      <div className="text-[13px] font-medium">
        <span id={`${idPrefix}-organization-label`}>{tr("Organization")}</span>
        <DropdownSelect
          aria-labelledby={`${idPrefix}-organization-label`}
          className="mt-1.5 w-56"
          value={organizationId}
          onValueChange={(value) => onChange({ organizationId: value, role })}
        >
          {allowNone && (
            <DropdownSelectOption value="none">
              {tr("No organization yet")}
            </DropdownSelectOption>
          )}
          {organizations.map((o) => (
            <DropdownSelectOption key={o.id} value={o.id}>
              {o.name}
            </DropdownSelectOption>
          ))}
        </DropdownSelect>
      </div>
      {organizationId !== "none" && (
        <div className="text-[13px] font-medium">
          <span id={`${idPrefix}-role-label`}>{tr("Role")}</span>
          <DropdownSelect
            aria-labelledby={`${idPrefix}-role-label`}
            className="mt-1.5 w-40"
            value={role}
            onValueChange={(value) =>
              onChange({ organizationId, role: value as Role })
            }
          >
            {roles.map((r) => (
              <DropdownSelectOption key={r.value} value={r.value}>
                {tr(r.label)}
              </DropdownSelectOption>
            ))}
          </DropdownSelect>
        </div>
      )}
    </>
  );
}

function CreateAccount({
  organizations,
  onCancel,
  onCreated,
}: {
  organizations: AdminOrganization[];
  onCancel: () => void;
  onCreated: (notice: string) => void;
}) {
  const [membership, setMembership] = useState<{
    organizationId: string;
    role: Role;
  }>({ organizationId: "none", role: "member" });
  const [instanceAdmin, setInstanceAdmin] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = formValue(form, "password");
    setPending(true);
    setError(undefined);
    try {
      const result = await adminRequest<{
        user: { email: string };
        organization: { name: string } | null;
      }>("/users", {
        method: "POST",
        body: {
          name: formValue(form, "name"),
          email: formValue(form, "email"),
          ...(password && { password }),
          instanceAdmin,
          ...(membership.organizationId !== "none" && {
            organization: {
              id: membership.organizationId,
              role: membership.role,
            },
          }),
        },
      });
      onCreated(
        `${
          result.organization
            ? tr("Created {email} in {organization}.", {
                email: result.user.email,
                organization: result.organization.name,
              })
            : tr("Created {email}.", { email: result.user.email })
        } ${
          password
            ? tr("Share the password privately.")
            : tr("They sign in with single sign-on or “Forgot password”.")
        }`,
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label={tr("New account")}
      className="space-y-4 border-t border-border bg-muted/30 px-5 py-4"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-[13px] font-medium">
          {tr("Full name")}
          <Input
            name="name"
            required
            autoComplete="off"
            className={fieldClass}
          />
        </label>
        <label className="block text-[13px] font-medium">
          {tr("Work email")}
          <Input
            name="email"
            type="email"
            required
            autoComplete="off"
            className={fieldClass}
          />
        </label>
        <label className="block text-[13px] font-medium sm:col-span-2">
          {rich("Initial password <note>(optional)</note>", {
            note: (text) => (
              <span className="font-normal text-muted-foreground">{text}</span>
            ),
          })}
          <Input
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            className={fieldClass}
          />
          <span className="mt-1 block text-xs font-normal text-muted-foreground">
            {tr(
              "At least 10 characters, no spaces. Leave empty for single sign-on or “Forgot password”.",
            )}
          </span>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <OrganizationRolePicker
          idPrefix="new-account"
          organizations={organizations}
          allowNone
          {...membership}
          onChange={setMembership}
        />
      </div>
      <label className="flex items-start gap-2 text-[13px]">
        <Checkbox
          checked={instanceAdmin}
          onCheckedChange={(checked) => setInstanceAdmin(checked === true)}
          className="mt-0.5"
        />
        <span>
          <span className="font-medium">{tr("Instance administrator")}</span>
          <span className="block text-xs text-muted-foreground">
            {tr(
              "Can open this console and manage every account and organization.",
            )}
          </span>
        </span>
      </label>
      <InlineError>{error}</InlineError>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? tr("Creating…") : tr("Create account")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function PersonRow({
  user,
  self,
  organizations,
  onChanged,
}: {
  user: AdminUser;
  self: boolean;
  organizations: AdminOrganization[];
  onChanged: () => void;
}) {
  return (
    <Collapsible data-testid="admin-person" className="text-[13px]">
      <div className="flex flex-wrap items-center gap-3 px-5 py-3">
        <Avatar
          userId={user.id}
          name={user.name || user.email}
          image={user.image}
          size="sm"
        />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 font-medium">
            <span className="truncate">{user.name || user.email}</span>
            {self && <Badge>{tr("You")}</Badge>}
            {user.instanceAdmin && (
              <Badge tone="info">{tr("Administrator")}</Badge>
            )}
            {user.deletedAt ? (
              <Badge tone="danger">{tr("Deleted")}</Badge>
            ) : (
              <>
                {user.deactivatedAt && (
                  <Badge tone="danger">{tr("Deactivated")}</Badge>
                )}
                {!user.emailVerified && (
                  <Badge tone="warning">{tr("Unverified")}</Badge>
                )}
              </>
            )}
          </p>
          {user.deletedAt ? (
            <p className="truncate text-xs text-muted-foreground">
              {tr("Deleted by its owner {date}.", {
                date: date(user.deletedAt),
              })}
            </p>
          ) : (
            <p className="truncate text-xs text-muted-foreground">
              {user.email}
              {user.handle && ` · @${user.handle}`}
              {" · "}
              {user.organizations.length
                ? user.organizations
                    .map((o) => `${o.name} (${roleWord(o.role)})`)
                    .join(", ")
                : tr("no organization")}
            </p>
          )}
        </div>
        <p className="hidden text-xs text-muted-foreground sm:block">
          {user.lastActiveAt
            ? tr("Active {time}", { time: date(user.lastActiveAt) })
            : tr("Created {date}", { date: date(user.createdAt) })}
        </p>
        {!user.deletedAt && (
          <CollapsibleTrigger
            render={
              <Button
                size="sm"
                variant="secondary"
                aria-label={tr("Manage {name}", {
                  name: user.name || user.email,
                })}
              />
            }
          >
            {tr("Manage")}
          </CollapsibleTrigger>
        )}
      </div>
      {!user.deletedAt && (
        <CollapsiblePanel>
          <ManagePerson
            user={user}
            self={self}
            organizations={organizations.filter(
              (o) => !user.organizations.some((m) => m.id === o.id),
            )}
            onChanged={onChanged}
          />
        </CollapsiblePanel>
      )}
    </Collapsible>
  );
}

function ManagePerson({
  user,
  self,
  organizations,
  onChanged,
}: {
  user: AdminUser;
  self: boolean;
  organizations: AdminOrganization[];
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [password, setPassword] = useState("");
  const [membership, setMembership] = useState<{
    organizationId: string;
    role: Role;
  }>({ organizationId: organizations[0]?.id ?? "none", role: "member" });
  const act = async (
    name: string,
    path: string,
    body: unknown,
    success: string,
  ) => {
    setBusy(name);
    setError(undefined);
    setDone(undefined);
    try {
      await adminRequest(`/users/${encodeURIComponent(user.id)}${path}`, {
        method: "POST",
        body,
      });
      setDone(success);
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(undefined);
    }
  };
  const label = user.name || user.email;
  return (
    <div className="space-y-4 border-t border-border bg-muted/30 px-5 py-4">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={Boolean(busy) || Boolean(user.deactivatedAt)}
          onClick={() =>
            void act(
              "admin",
              "/administrator",
              { instanceAdmin: !user.instanceAdmin },
              user.instanceAdmin
                ? tr("{name} is no longer an instance administrator.", {
                    name: label,
                  })
                : tr("{name} is an instance administrator.", { name: label }),
            )
          }
        >
          <ShieldUser className="size-3.5" />
          {user.instanceAdmin
            ? tr("Remove administrator")
            : tr("Make administrator")}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={Boolean(busy) || Boolean(user.deactivatedAt)}
          onClick={() =>
            void act(
              "reset",
              "/password-reset",
              {},
              tr("A password reset link was sent to {email}.", {
                email: user.email,
              }),
            )
          }
        >
          <Mail className="size-3.5" /> {tr("Send password reset link")}
        </Button>
        {user.deactivatedAt ? (
          <Button
            size="sm"
            disabled={Boolean(busy)}
            onClick={() =>
              void act(
                "reactivate",
                "/deactivation",
                { deactivated: false },
                tr("{name} can sign in again.", { name: label }),
              )
            }
          >
            {tr("Reactivate")}
          </Button>
        ) : (
          !self &&
          (confirmDeactivate ? (
            <>
              <Button
                size="sm"
                variant="danger"
                disabled={Boolean(busy)}
                onClick={() =>
                  void act(
                    "deactivate",
                    "/deactivation",
                    { deactivated: true },
                    tr("{name} is deactivated and signed out everywhere.", {
                      name: label,
                    }),
                  ).then(() => setConfirmDeactivate(false))
                }
              >
                {tr("Confirm: deactivate {name}", { name: label })}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmDeactivate(false)}
              >
                {tr("Keep active")}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(busy)}
              onClick={() => setConfirmDeactivate(true)}
            >
              {tr("Deactivate…")}
            </Button>
          ))
        )}
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void act(
            "password",
            "/password",
            { password },
            tr("New password set for {name}; their sessions were signed out.", {
              name: label,
            }),
          ).then(() => setPassword(""));
        }}
      >
        <label className="block min-w-56 text-[13px] font-medium">
          {tr("Set a new password")}
          <Input
            type="password"
            autoComplete="new-password"
            value={password}
            minLength={10}
            onChange={(e) => setPassword(e.target.value)}
            className={fieldClass}
          />
        </label>
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={Boolean(busy) || password.length < 10}
        >
          {tr("Set password")}
        </Button>
      </form>
      {organizations.length > 0 && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy("member");
            setError(undefined);
            setDone(undefined);
            adminRequest<{ organization: { name: string } }>(
              `/organizations/${encodeURIComponent(membership.organizationId)}/members`,
              {
                method: "POST",
                body: { userId: user.id, role: membership.role },
              },
            )
              .then((result) => {
                setDone(
                  tr("{name} joined {organization}.", {
                    name: label,
                    organization: result.organization.name,
                  }),
                );
                onChanged();
              })
              .catch((e: unknown) => setError(message(e)))
              .finally(() => setBusy(undefined));
          }}
        >
          <OrganizationRolePicker
            idPrefix={`member-${user.id}`}
            organizations={organizations}
            allowNone={false}
            {...membership}
            onChange={setMembership}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={Boolean(busy) || membership.organizationId === "none"}
          >
            {tr("Add to organization")}
          </Button>
        </form>
      )}
      <InlineError>{error}</InlineError>
      {done && (
        <p role="status" className="text-xs text-success">
          {done}
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------- organizations

function Organizations() {
  const { data, error, reload } = useAdminResource<{
    organizations: AdminOrganization[];
  }>("/organizations");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string>();
  if (error && !data) return <LoadFailure error={error} retry={reload} />;
  return (
    <SettingsSection
      id="organizations"
      icon={<Building2 />}
      title={tr("Organizations")}
      action={
        <Button size="sm" onClick={() => setCreating((c) => !c)}>
          <Building2 className="size-3.5" /> {tr("New organization")}
        </Button>
      }
    >
      {creating && (
        <CreateOrganization
          onCancel={() => setCreating(false)}
          onCreated={(text) => {
            setCreating(false);
            setNotice(text);
            reload();
          }}
        />
      )}
      {notice && (
        <SettingsBody className="py-2.5">
          <p role="status" className="text-[13px] text-success">
            {notice}
          </p>
        </SettingsBody>
      )}
      <div className="border-t border-border">
        {!data ? (
          <p className="px-5 py-6 text-center text-[13px] text-muted-foreground">
            {tr("Loading…")}
          </p>
        ) : (
          <SettingsList
            isEmpty={data.organizations.length === 0}
            empty={tr("No organizations")}
          >
            {data.organizations.map((o) => (
              <OrganizationRow key={o.id} organization={o} onChanged={reload} />
            ))}
          </SettingsList>
        )}
      </div>
    </SettingsSection>
  );
}

function CreateOrganization({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (notice: string) => void;
}) {
  const me = useSessionUser();
  const [name, setName] = useState("");
  const [handle, setHandle] = useState<string | null>(null);
  const [owner, setOwner] = useState(me.email);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const handleValue = handle ?? suggestOrganizationHandle(name);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    try {
      const result = await adminRequest<{
        organization: { name: string; slug: string };
      }>("/organizations", {
        method: "POST",
        body: {
          name,
          slug: normalizeOrganizationHandle(handleValue),
          owner: { email: owner },
        },
      });
      onCreated(
        tr("Created {name} (/{handle}) owned by {owner}.", {
          name: result.organization.name,
          handle: result.organization.slug,
          owner,
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label={tr("New organization")}
      className="space-y-4 border-t border-border bg-muted/30 px-5 py-4"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-[13px] font-medium">
          {tr("Organization name")}
          <Input
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={fieldClass}
          />
        </label>
        <label className="block text-[13px] font-medium">
          {tr("Handle")}
          <Input
            required
            value={handleValue}
            onChange={(e) => setHandle(e.target.value)}
            className={fieldClass}
          />
          <span className="mt-1 block text-xs font-normal text-muted-foreground">
            {tr("Its address: {address}", {
              address: `${window.location.host}/${normalizeOrganizationHandle(handleValue) || "…"}`,
            })}
          </span>
        </label>
        <label className="block text-[13px] font-medium sm:col-span-2">
          {tr("Owner’s email")}
          <Input
            type="email"
            required
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            className={fieldClass}
          />
          <span className="mt-1 block text-xs font-normal text-muted-foreground">
            {tr("Must be an existing account.")}
          </span>
        </label>
      </div>
      <InlineError>{error}</InlineError>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? tr("Creating…") : tr("Create organization")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function OrganizationRow({
  organization,
  onChanged,
}: {
  organization: AdminOrganization;
  onChanged: () => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    setDone(undefined);
    try {
      await adminRequest(
        `/organizations/${encodeURIComponent(organization.id)}/members`,
        { method: "POST", body: { email, role } },
      );
      setDone(
        tr("{name} joined {organization}.", {
          name: email,
          organization: organization.name,
        }),
      );
      setEmail("");
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Collapsible data-testid="admin-organization" className="text-[13px]">
      <div className="flex flex-wrap items-center gap-3 px-5 py-3">
        <span
          aria-hidden
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-sm font-semibold text-accent-foreground"
        >
          {organization.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 truncate font-medium">
            {organization.name}
            {organization.deletion && (
              <Badge tone="danger">
                {organization.deletion.status === "deleting"
                  ? tr("Being deleted")
                  : tr("Deletion scheduled for {date}", {
                      date: date(organization.deletion.deleteAfter),
                    })}
              </Badge>
            )}
          </p>
          {organization.deletion?.error && (
            <p className="text-xs text-destructive">
              {trServer(organization.deletion.error)}
            </p>
          )}
          <p className="truncate text-xs text-muted-foreground">
            {`/${organization.slug} · `}
            {tr(
              { one: "{count} member", other: "{count} members" },
              { count: organization.members },
            )}
            {organization.pendingInvitations > 0 &&
              ` · ${tr(
                { one: "{count} invited", other: "{count} invited" },
                { count: organization.pendingInvitations },
              )}`}
            {" · "}
            {organization.owners.length
              ? tr("owned by {names}", {
                  names: organization.owners
                    .map((o) => o.name || o.email)
                    .join(", "),
                })
              : tr("no owner")}
          </p>
        </div>
        <p className="hidden text-xs text-muted-foreground sm:block">
          {trc("feminine", "Created {date}", {
            date: date(organization.createdAt),
          })}
        </p>
        <CollapsibleTrigger render={<Button size="sm" variant="secondary" />}>
          {tr("Add member")}
        </CollapsibleTrigger>
      </div>
      <CollapsiblePanel>
        <form
          onSubmit={(e) => void submit(e)}
          aria-label={tr("Add a member to {name}", {
            name: organization.name,
          })}
          className="flex flex-wrap items-end gap-3 border-t border-border bg-muted/30 px-5 py-4"
        >
          <label className="block min-w-56 flex-1 text-[13px] font-medium">
            {tr("Email of an existing account")}
            <Input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={fieldClass}
            />
          </label>
          <div className="text-[13px] font-medium">
            <span id={`org-${organization.id}-role`}>{tr("Role")}</span>
            <DropdownSelect
              aria-labelledby={`org-${organization.id}-role`}
              className="mt-1.5 w-40"
              value={role}
              onValueChange={(value) => setRole(value as Role)}
            >
              {roles.map((r) => (
                <DropdownSelectOption key={r.value} value={r.value}>
                  {tr(r.label)}
                </DropdownSelectOption>
              ))}
            </DropdownSelect>
          </div>
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? tr("Adding…") : tr("Add")}
          </Button>
          <div className="w-full">
            <InlineError>{error}</InlineError>
            {done && (
              <p role="status" className="text-xs text-success">
                {done}
              </p>
            )}
          </div>
        </form>
      </CollapsiblePanel>
    </Collapsible>
  );
}

// ------------------------------------------------------------------ activity

function ActivityLog() {
  const { data, error, reload } = useAdminResource<ActivityPage>("/activity");
  const [later, setLater] = useState<{
    after: ActivityPage;
    events: ActivityPage["events"];
    before: string | null;
  }>();
  const [loading, setLoading] = useState(false);
  const older = data && later?.after === data ? later.events : [];
  const before =
    data && later?.after === data ? later.before : (data?.before ?? null);
  if (error && !data) return <LoadFailure error={error} retry={reload} />;
  const events = [...(data?.events ?? []), ...older];
  return (
    <SettingsSection id="activity" icon={<Activity />} title={tr("Activity")}>
      {!data ? (
        <p className="px-5 py-6 text-center text-[13px] text-muted-foreground">
          {tr("Loading…")}
        </p>
      ) : (
        <SettingsList isEmpty={events.length === 0} empty={tr("No activity")}>
          {events.map((event) => (
            <div
              key={event.id}
              data-testid="admin-activity"
              className="px-5 py-2.5 text-[13px]"
            >
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-medium">
                  {event.actor?.name ??
                    (event.via === "cli"
                      ? tr("Server command line")
                      : "Lictory")}
                </span>
                <span className="min-w-0 flex-1">
                  {trServer(event.label)}
                  {event.target?.label && (
                    <span className="text-muted-foreground">
                      {" "}
                      · {event.target.label}
                    </span>
                  )}
                </span>
                <time
                  dateTime={event.createdAt}
                  className="shrink-0 text-xs text-muted-foreground tabular-nums"
                >
                  {dateTime(event.createdAt)}
                </time>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge>
                  {event.via === "cli" ? tr("Server") : tr("Admin console")}
                </Badge>
                {event.actor?.email && <span>{event.actor.email}</span>}
              </div>
            </div>
          ))}
        </SettingsList>
      )}
      {before && (
        <div className="border-t border-border px-5 py-3 text-center">
          <Button
            size="sm"
            variant="ghost"
            disabled={loading}
            onClick={() => {
              if (!data) return;
              setLoading(true);
              void adminRequest<ActivityPage>(
                `/activity?before=${encodeURIComponent(before)}`,
              )
                .then((page) =>
                  setLater({
                    after: data,
                    events: [...older, ...page.events],
                    before: page.before,
                  }),
                )
                .catch(() => undefined)
                .finally(() => setLoading(false));
            }}
          >
            {loading ? tr("Loading…") : tr("Show older entries")}
          </Button>
        </div>
      )}
    </SettingsSection>
  );
}
