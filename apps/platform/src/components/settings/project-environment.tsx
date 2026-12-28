import { Switch } from "@lictory/ui/switch";
import { useId, useState, type ReactNode } from "react";
import { Textarea } from "@ui-sdk/react/textarea";
import {
  BookOpen,
  Database,
  Globe,
  KeyRound,
  Plug,
  Terminal,
  Variable,
} from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { getProjectEnvironment } from "@lictory/core/factory/environment";
import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  projectEnvironment,
  projectSecretInput,
  projectSecretName,
  serviceKinds,
  secretsIn,
  type ProjectService,
} from "@lictory/machine-protocol/environment";
import { hostRule } from "@lictory/machine-protocol/network";
import { Button } from "@lictory/ui/button";
import { inputClass } from "@lictory/ui/input";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  SettingsBody,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  Choice,
  Field,
  QueryState,
  message,
  SettingsDialog,
  useSettingsQuery,
} from "./factory-fields";
import { protocolText } from "./protocol-text";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

type Result = Awaited<ReturnType<typeof getProjectEnvironment>>;
type Environment = NonNullable<Result["environment"]>;
type Item = {
  kind:
    "setup" | "hosts" | "service" | "variable" | "secret" | "tool" | "skill";
  name?: string;
  remove?: boolean;
};

export function ProjectEnvironmentSettings({
  projectId,
}: {
  projectId: string;
}) {
  const { organization } = useWorkspace();
  const [changing, setChanging] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [chosen, setChosen] = useState<string>();
  const query = useSettingsQuery<Result>("getProjectEnvironment", {
    projectId,
    repositoryId: chosen,
  });
  const [item, setItem] = useState<Item>();
  const data = query.data;
  if (!data) return <QueryState query={query} />;
  const { environment: e, repositories, repositoryId } = data;
  if (!e || !repositoryId)
    return (
      <SettingsSection
        id="environment"
        title={tr("Link a repository first")}
        icon={<Terminal />}
        description={tr("Each repository has its own setup for this project.")}
      >
        <SettingsBody>
          <Button
            render={<Link href={paths.settings(organization.slug, "code")} />}
          >
            {tr("Open code hosts")}
          </Button>
        </SettingsBody>
      </SettingsSection>
    );
  const ids = { organizationId: organization.id, projectId, repositoryId };
  function section(
    id: Item["kind"],
    title: string,
    icon: ReactNode,
    description: string,
    action: string,
    rows: { name: string; detail?: string; key?: string }[],
    empty: string,
  ) {
    return (
      <SettingsSection
        id={"environment-" + id}
        title={title}
        icon={icon}
        description={description}
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setItem({ kind: id })}
          >
            {action}
          </Button>
        }
      >
        <SettingsList empty={empty} isEmpty={!rows.length}>
          {rows.map(({ name, key = name, detail }) => (
            <div
              key={key}
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[13px]"
            >
              <div className="min-w-0 flex-1 basis-36 wrap-anywhere">
                <div
                  className={
                    id === "service" ? "font-medium" : "font-mono text-xs"
                  }
                >
                  {name}
                </div>
                {detail && (
                  <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                    {detail}
                  </div>
                )}
              </div>
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={
                    id === "secret"
                      ? tr("Replace {name}", { name })
                      : tr("Edit {name}", { name })
                  }
                  onClick={() => setItem({ kind: id, name: key })}
                >
                  {id === "secret" ? tr("Replace") : tr("Edit")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={tr("Delete {name}", { name })}
                  onClick={() => setItem({ kind: id, name: key, remove: true })}
                >
                  {tr("Delete")}
                </Button>
              </div>
            </div>
          ))}
        </SettingsList>
        {id === "secret" && (
          <SettingsBody>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] font-medium">
                {tr("Allow on personal machines")}
              </p>
              <Switch
                aria-label={tr("Allow on personal machines")}
                checked={e?.allowPersonalMachines ?? false}
                disabled={changing}
                onCheckedChange={async (allowed) => {
                  setChanging(true);
                  setProblem(undefined);
                  try {
                    await callCapability("updateProjectEnvironment", {
                      ...ids,
                      allowPersonalMachines: allowed,
                    });
                    query.reload();
                  } catch (error) {
                    setProblem(message(error));
                  } finally {
                    setChanging(false);
                  }
                }}
              />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {tr(
                "Applies to every repository in this project. Anyone who controls a personal machine can read the secrets it receives, including setup secrets.",
              )}
            </p>
            <InlineError>{problem}</InlineError>
          </SettingsBody>
        )}
      </SettingsSection>
    );
  }
  return (
    <>
      <div className="space-y-2 px-1">
        {repositories.length > 1 ? (
          <Choice
            label={tr("Repository")}
            value={repositoryId}
            options={repositories.map((r) => ({
              value: r.id,
              label: r.fullName,
            }))}
            onChange={setChosen}
          />
        ) : (
          <p className="font-mono text-[13px] wrap-anywhere">
            {repositories[0]!.fullName}
          </p>
        )}
        <p className="text-[13px] text-muted-foreground">
          {tr(
            "Changes apply to new tasks in this repository. Running tasks keep their setup.",
          )}
        </p>
      </div>
      <SettingsSection
        id="environment-setup"
        icon={<Terminal />}
        title={tr("Setup")}
        description={tr("Run a command before work starts, such as npm ci.")}
        action={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setItem({ kind: "setup" })}
          >
            {tr("Edit setup")}
          </Button>
        }
      >
        <SettingsBody className="space-y-1 text-[13px] wrap-anywhere">
          {e.setupCommand ? (
            <pre className="text-xs whitespace-pre-wrap">{e.setupCommand}</pre>
          ) : (
            tr("No setup command")
          )}
          <p className="text-xs text-muted-foreground">
            {e.image ?? tr("Use the repository’s image or Lictory’s default")}
          </p>
        </SettingsBody>
      </SettingsSection>
      {section(
        "service",
        tr("Services"),
        <Database />,
        tr(
          "Start a fresh service for each task, such as PostgreSQL for tests.",
        ),
        tr("Add service"),
        e.services.map((s, i) => ({
          key: String(i),
          name: s.kind === "image" ? s.image! : serviceKinds[s.kind].label,
          detail:
            "localhost:" +
            (s.port ?? (s.kind !== "image" && serviceKinds[s.kind].port)),
        })),
        tr("No services"),
      )}
      {section(
        "variable",
        tr("Variables"),
        <Variable />,
        tr(
          "Give setup and agents a plain value, such as NODE_ENV=test. Keep passwords in Secrets.",
        ),
        tr("Add variable"),
        Object.entries(e.variables).map(([name, detail]) => ({ name, detail })),
        tr("No variables"),
      )}
      {section(
        "secret",
        tr("Secrets"),
        <KeyRound />,
        tr(
          "Save sensitive values such as NPM_TOKEN. Only names and access are shown.",
        ),
        tr("Add secret"),
        e.secrets.map((s) => ({
          name: s.name,
          detail:
            s.scope === "setup" ? tr("Setup only") : tr("Setup and agent"),
        })),
        tr("No secrets"),
      )}
      <SettingsSection
        id="environment-hosts"
        icon={<Globe />}
        title={tr("Allowed hosts")}
        description={tr(
          "Limit network access further, for example to registry.npmjs.org.",
        )}
        action={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setItem({ kind: "hosts" })}
          >
            {tr("Edit hosts")}
          </Button>
        }
      >
        <SettingsBody className="text-[13px] wrap-anywhere">
          {e.allowedHosts === null
            ? tr("Whatever the machine allows")
            : e.allowedHosts.length
              ? e.allowedHosts.join(" · ")
              : tr("No external hosts")}
        </SettingsBody>
      </SettingsSection>
      {section(
        "tool",
        tr("Tools (MCP)"),
        <Plug />,
        tr("Connect a tool server, such as a search service for your docs."),
        tr("Add tool"),
        Object.entries(e.mcpServers).map(([name, s]) => ({
          name,
          detail: "url" in s ? s.url : s.command[0],
        })),
        tr("No extra tools"),
      )}
      {section(
        "skill",
        tr("Skills"),
        <BookOpen />,
        tr(
          "Give agents instructions to use when needed, such as how to run browser tests.",
        ),
        tr("Add skill"),
        e.skills.map((s) => ({ name: s.name, detail: s.text })),
        tr("No extra skills"),
      )}
      {item && (
        <Editor
          item={item}
          environment={e}
          close={() => setItem(undefined)}
          submit={async (changes, command = "updateProjectEnvironment") => {
            await callCapability(command, { ...ids, ...changes });
            setItem(undefined);
            query.reload();
          }}
        />
      )}
    </>
  );
}

function Lines({
  label,
  value,
  onChange,
  placeholder,
  hint,
  rows = 3,
  error,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  placeholder: string;
  hint?: string;
  rows?: number;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        className={cn(inputClass, "h-auto resize-y py-2 font-mono text-[13px]")}
        aria-invalid={!!error}
        aria-describedby={hint || error ? id + "-hint" : undefined}
      />
      {error ? (
        <InlineError id={id + "-hint"}>{error}</InlineError>
      ) : (
        hint && (
          <p id={id + "-hint"} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  );
}
const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
function pairs(text: string) {
  const entries = lines(text).map((line) => {
    const i = line.indexOf("=");
    if (i < 1)
      throw new Error(
        tr("Write one name and value per line, such as MODE=test."),
      );
    return [line.slice(0, i).trim(), line.slice(i + 1)];
  });
  const result = Object.fromEntries(entries) as Record<string, string>;
  if (entries.length !== Object.keys(result).length)
    throw new Error(tr("Use each name only once."));
  return result;
}
const titles: Record<
  Item["kind"],
  { edit: Message; add?: Message; remove?: Message }
> = {
  setup: { edit: msg("Edit setup") },
  hosts: { edit: msg("Edit allowed hosts") },
  service: {
    add: msg("Add service"),
    edit: msg("Edit service"),
    remove: msg("Delete service?"),
  },
  tool: {
    add: msg("Add tool"),
    edit: msg("Edit tool"),
    remove: msg("Delete tool?"),
  },
  skill: {
    add: msg("Add skill"),
    edit: msg("Edit skill"),
    remove: msg("Delete skill?"),
  },
  variable: {
    add: msg("Add variable"),
    edit: msg("Edit variable"),
    remove: msg("Delete variable?"),
  },
  secret: {
    add: msg("Add secret"),
    edit: msg("Replace secret"),
    remove: msg("Delete secret?"),
  },
};
function Editor({
  item,
  environment: e,
  close,
  submit,
}: {
  item: Item;
  environment: Environment;
  close: () => void;
  submit: (changes: object, command?: string) => Promise<void>;
}) {
  const { kind, name: previous, remove } = item;
  const editing = previous !== undefined;
  const service =
    editing && kind === "service" ? e.services[Number(previous)] : undefined;
  const server =
    editing && kind === "tool" ? e.mcpServers[previous] : undefined;
  const secret = e.secrets.find((s) => s.name === previous);
  const [name, setName] = useState(previous ?? "");
  const [value, setValue] = useState(
    kind === "setup"
      ? (e.setupCommand ?? "")
      : kind === "hosts"
        ? (e.allowedHosts?.join("\n") ?? "")
        : kind === "variable"
          ? (e.variables[name] ?? "")
          : kind === "skill"
            ? (e.skills.find((s) => s.name === name)?.text ?? "")
            : server
              ? "url" in server
                ? server.url
                : server.command.join("\n")
              : "",
  );
  const [scope, setScope] = useState(secret?.scope ?? "setup");
  const [image, setImage] = useState(
    kind === "setup" ? (e.image ?? "") : (service?.image ?? ""),
  );
  const [port, setPort] = useState(String(service?.port ?? ""));
  const [type, setType] = useState<ProjectService["kind"]>(
    service?.kind ?? "postgres",
  );
  const [network, setNetwork] = useState(
    e.allowedHosts === null
      ? "default"
      : e.allowedHosts.length
        ? "list"
        : "none",
  );
  const [remote, setRemote] = useState(!server || "url" in server);
  const [extra, setExtra] = useState(() =>
    Object.entries(
      server
        ? "url" in server
          ? server.headers
          : server.environment
        : (service?.environment ?? {}),
    )
      .map(([k, v]) => k + "=" + v)
      .join("\n"),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const problem = (field: string, text: string) => setErrors({ [field]: text });
  const edit = editing || kind === "setup" || kind === "hosts";
  const title = tr(
    titles[kind][remove ? "remove" : edit ? "edit" : "add"] ??
      titles[kind].edit,
  );
  const dictionaries = {
    variable: e.variables,
    tool: e.mcpServers,
    secret: Object.fromEntries(e.secrets.map((s) => [s.name, true])),
    skill: Object.fromEntries(e.skills.map((s) => [s.name, true])),
  };
  const defaults = type === "image" ? undefined : serviceKinds[type];
  async function save() {
    setErrors({});
    const key = name.trim();
    if (kind === "setup") {
      const check = projectEnvironment.shape.image.safeParse(image || null);
      if (!check.success)
        return problem("image", protocolText(check.error.issues[0]!.message));
      if (value.length > 4000)
        return problem("value", tr("Keep setup under 4,001 characters."));
      return submit({ image: check.data, setupCommand: value.trim() || null });
    }
    if (kind === "hosts") {
      const hosts = network === "list" ? lines(value) : [];
      if (network === "list" && !hosts.length)
        return problem(
          "value",
          tr("Add at least one host or choose no external hosts."),
        );
      if (hosts.length > 200)
        return problem("value", tr("List up to 200 hosts."));
      for (const host of hosts) {
        const check = hostRule.safeParse(host);
        if (!check.success)
          return problem("value", protocolText(check.error.issues[0]!.message));
      }
      return submit({ allowedHosts: network === "default" ? null : hosts });
    }
    if (kind !== "service" && !remove) {
      if (key !== previous && Object.hasOwn(dictionaries[kind], key))
        return problem("name", tr("That name is already in use."));
      if (
        (kind === "variable" && Object.hasOwn(dictionaries.secret, key)) ||
        (kind === "secret" && Object.hasOwn(dictionaries.variable, key))
      )
        return problem(
          "name",
          tr("Variables and secrets need different names."),
        );
      const schema =
        kind === "secret"
          ? projectSecretName
          : kind === "variable"
            ? projectEnvironment.shape.variables.unwrap().keyType
            : projectEnvironment.shape.mcpServers.unwrap().keyType;
      const check = schema.safeParse(key);
      if (!check.success)
        return problem("name", protocolText(check.error.issues[0]!.message));
    }
    if (kind === "secret") {
      if (remove) return submit({ name: previous }, "deleteProjectSecret");
      const check = projectSecretInput.safeParse({ value, scope });
      if (!check.success)
        return problem("value", protocolText(check.error.issues[0]!.message));
      return submit({ name: key, value, scope }, "putProjectSecret");
    }
    let values: Record<string, string> = {};
    if (!remove && (kind === "service" || kind === "tool")) {
      try {
        values = pairs(extra);
      } catch (error) {
        return problem(
          "extra",
          error instanceof Error
            ? error.message
            : tr("Check the names and values."),
        );
      }
    }
    if (kind === "service") {
      const services = [...e.services];
      if (remove) services.splice(Number(previous), 1);
      else {
        const row = {
          kind: type,
          port: port ? Number(port) : null,
          image: image || null,
          environment: values,
        };
        services[editing ? Number(previous) : services.length] = row;
        const check = projectEnvironment.shape.services.safeParse(services);
        if (!check.success) {
          const issue = check.error.issues[0]!;
          return problem(
            issue.path.includes("image")
              ? "image"
              : issue.path.includes("environment")
                ? "extra"
                : "port",
            protocolText(issue.message),
          );
        }
      }
      return submit({ services });
    }
    if (kind === "skill") {
      const skills = e.skills.filter((s) => s.name !== previous);
      if (!remove) {
        if (!value.trim() || value.length > 40000)
          return problem(
            "value",
            tr("Enter instructions up to 40,000 characters."),
          );
        skills.push({ name: key, text: value.trim() });
      }
      return submit({ skills });
    }
    if (kind === "variable") {
      const variables = { ...e.variables };
      if (previous) delete variables[previous];
      if (!remove) variables[key] = value;
      return submit({ variables });
    }
    const mcpServers = { ...e.mcpServers };
    if (previous) delete mcpServers[previous];
    if (!remove) {
      for (const [field, text] of Object.entries({ value, extra })) {
        for (const wanted of secretsIn(text)) {
          if (!e.secrets.some((s) => s.name === wanted && s.scope === "agent"))
            return problem(
              field,
              tr("Add {name} as a secret the agent can read first.", {
                name: wanted,
              }),
            );
        }
      }
      mcpServers[key] = remote
        ? { url: value.trim(), headers: values }
        : { command: lines(value), environment: values };
      const check = projectEnvironment.shape.mcpServers.safeParse(mcpServers);
      if (!check.success)
        return problem(
          "value",
          remote
            ? tr("Enter an HTTP or HTTPS address and check the headers.")
            : tr("Enter the command and its arguments, one per line."),
        );
    }
    return submit({ mcpServers });
  }
  return (
    <SettingsDialog
      title={title}
      action={remove ? tr("Delete") : edit ? tr("Save changes") : title}
      danger={remove}
      onClose={close}
      save={save}
    >
      {remove ? (
        <p>
          {tr(
            "New tasks will no longer get {name}. Running tasks keep their current setup.",
            {
              name:
                (service
                  ? service.kind === "image"
                    ? service.image
                    : serviceKinds[service.kind].label
                  : previous) ?? "",
            },
          )}
        </p>
      ) : (
        <>
          {kind === "setup" && (
            <>
              <Lines
                label={tr("Setup command")}
                placeholder={tr("e.g. npm ci")}
                value={value}
                onChange={setValue}
                error={errors.value}
                hint={tr(
                  "With secrets, setup runs on the default branch. Only use code you trust.",
                )}
              />
              <Field
                label={tr("Container image (optional)")}
                placeholder={tr("e.g. node:24")}
                value={image}
                onChange={(e) => setImage(e.target.value)}
                error={errors.image}
                hint={tr(
                  "Leave blank to use the repository’s image or Lictory’s default.",
                )}
              />
            </>
          )}
          {kind === "hosts" && (
            <>
              <Choice
                label={tr("Network access")}
                value={network}
                onChange={setNetwork}
                options={[
                  {
                    value: "default",
                    label: tr("Whatever the machine allows"),
                  },
                  { value: "list", label: tr("Only listed hosts") },
                  { value: "none", label: tr("No external hosts") },
                ]}
              />
              {network === "list" && (
                <Lines
                  label={tr("Allowed hosts")}
                  value={value}
                  onChange={setValue}
                  placeholder={"registry.npmjs.org\n*.example.com"}
                  hint={tr(
                    "One per line. Use registries for common package hosts.",
                  )}
                  error={errors.value}
                />
              )}
            </>
          )}
          {kind === "service" && (
            <>
              <Choice
                label={tr("Service")}
                value={type}
                onChange={(v) => {
                  setType(v);
                  setImage("");
                  setPort("");
                  setExtra("");
                }}
                options={[
                  { value: "postgres", label: "PostgreSQL" },
                  { value: "mysql", label: "MySQL" },
                  { value: "redis", label: "Redis" },
                  { value: "image", label: tr("Other") },
                ]}
              />
              <Field
                label={tr("Image")}
                value={image}
                required={!defaults}
                onChange={(e) => setImage(e.target.value)}
                placeholder={defaults?.image ?? tr("e.g. rabbitmq:4")}
                error={errors.image}
              />
              <Field
                label={tr("Port")}
                value={port}
                required={!defaults}
                onChange={(e) => setPort(e.target.value)}
                type="number"
                min={1}
                max={65535}
                placeholder={defaults ? String(defaults.port) : tr("e.g. 5672")}
                error={errors.port}
              />
              <Lines
                label={tr("Service variables (optional)")}
                value={extra}
                onChange={setExtra}
                placeholder={tr("e.g. POSTGRES_DB=test")}
                error={errors.extra}
                hint={tr("One per line. Never enter secrets here.")}
              />
            </>
          )}
          {(kind === "variable" ||
            kind === "secret" ||
            kind === "tool" ||
            kind === "skill") && (
            <Field
              label={tr("Name")}
              value={name}
              readOnly={kind === "secret" && editing}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                kind === "secret"
                  ? tr("e.g. NPM_TOKEN")
                  : kind === "variable"
                    ? tr("e.g. NODE_ENV")
                    : kind === "tool"
                      ? tr("e.g. docs")
                      : tr("e.g. browser-tests")
              }
              error={errors.name}
            />
          )}
          {kind === "secret" && (
            <>
              <Field
                label={tr("Secret value")}
                type="password"
                autoComplete="new-password"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                error={errors.value}
                hint={tr(
                  "Use at least eight characters. You can replace this value later.",
                )}
              />
              <Choice
                label={tr("Who can read it")}
                value={scope}
                onChange={setScope}
                options={[
                  { value: "setup", label: tr("Setup only") },
                  { value: "agent", label: tr("Setup and agent") },
                ]}
              />
              {scope === "agent" && (
                <p className="text-warning">
                  {tr(
                    "The agent and every command it runs can read this secret.",
                  )}
                </p>
              )}
            </>
          )}
          {kind === "variable" && (
            <Field
              label={tr("Value")}
              maxLength={4000}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={tr("e.g. test")}
              hint={tr("Visible in settings and possibly in logs.")}
            />
          )}
          {kind === "skill" && (
            <Lines
              label={tr("Instructions")}
              value={value}
              onChange={setValue}
              rows={6}
              placeholder={tr(
                "e.g. Run npm test before opening a pull request.",
              )}
              error={errors.value}
            />
          )}
          {kind === "tool" && (
            <>
              <Choice
                label={tr("Connect with")}
                value={remote ? "url" : "command"}
                onChange={(v) => {
                  setRemote(v === "url");
                  setValue("");
                  setExtra("");
                }}
                options={[
                  { value: "url", label: tr("Server address") },
                  { value: "command", label: tr("Local command") },
                ]}
              />
              {remote ? (
                <Field
                  label={tr("Server address")}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="https://docs.example.com/mcp"
                  error={errors.value}
                />
              ) : (
                <Lines
                  label={tr("Command")}
                  hint={tr("Put each argument on its own line.")}
                  value={value}
                  onChange={setValue}
                  placeholder={"node\ntools/search.js"}
                  error={errors.value}
                />
              )}
              <Lines
                label={
                  remote ? tr("Headers (optional)") : tr("Variables (optional)")
                }
                error={errors.extra}
                value={extra}
                onChange={setExtra}
                placeholder={
                  remote
                    ? "Authorization=Bearer ${DOCS_KEY}"
                    : "DOCS_KEY=${DOCS_KEY}"
                }
                hint={tr(
                  "One per line. Refer to an agent secret by name as shown. Never paste its value.",
                )}
              />
            </>
          )}
        </>
      )}
    </SettingsDialog>
  );
}
