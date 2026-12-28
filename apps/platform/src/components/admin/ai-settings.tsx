import { absoluteTime } from "@lictory/core/lib/work-items";
import { Popover, Picker } from "@lictory/ui/popover";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  CircleAlert,
  CircleCheck,
  ExternalLink,
  Lock,
  Mic,
  Server,
  Sparkles,
} from "lucide-react";
import {
  aiFieldLabels,
  secretFields,
  textProviderIds,
  textProviders,
  transcriptionProviderIds,
  transcriptionProviders,
  type AiField,
  type TextProvider,
  type TranscriptionProvider,
} from "@lictory/core/contracts/ai-provider";
import { Checkbox } from "@lictory/ui/checkbox";
import { Switch } from "@lictory/ui/switch";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input } from "@lictory/ui/input";
import { Badge } from "@lictory/ui/primitives";
import { SettingsSectionSkeleton } from "@lictory/ui/skeleton";
import {
  InlineError,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  adminRequest,
  useAdminResource,
  type AiCheckReport,
  type AiSettingsView,
  type Described,
} from "@lictory/platform/components/admin/admin-api";
import {
  intlLocale,
  msg,
  tr,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// The installation's AI providers, for instance administrators: one for
// text (reviews, proposal intake, Litto) and one for dictation. The server
// keeps the keys; this form only ever sends new ones and sees whether each
// is set. When the server's environment configures AI, the settings are
// shown read-only with the variables that set them.

type Part = "text" | "transcription";
type Values = Partial<Record<AiField, string>> & { provider: string };
type Form = {
  text: Values | null;
  // "default": live OpenAI dictation when text goes to OpenAI, else off.
  transcription: Values | "default" | null;
  timeoutSeconds: string;
};

const editableFields: AiField[] = [
  "model",
  "baseUrl",
  "apiKey",
  "region",
  "project",
  "location",
  "accessKeyId",
  "secretAccessKey",
  "tenantId",
  "clientId",
  "clientSecret",
  "structuredOutput",
];
const isSecret = (f: AiField) => secretFields.includes(f);

const specOf = (part: Part, provider: string) =>
  part === "text"
    ? (textProviders as Record<string, TextProvider>)[provider]
    : (transcriptionProviders as Record<string, TranscriptionProvider>)[
        provider
      ];

function fromStored(
  stored: Record<string, string | boolean> | null | undefined,
): Values | null {
  if (!stored) return null;
  const values: Values = { provider: String(stored.provider) };
  for (const f of editableFields)
    if (!isSecret(f) && typeof stored[f] === "string") values[f] = stored[f];
  return values;
}

// What the server needs: secrets only when typed (or "" to remove one).
function toInput(form: Form, removed: Set<string>) {
  const part = (name: Part, values: Values | null) => {
    if (!values) return null;
    const out: Record<string, string> = { provider: values.provider };
    for (const f of editableFields) {
      const v = values[f]?.trim();
      if (isSecret(f)) {
        if (v) out[f] = v;
        else if (removed.has(`${name}.${f}`)) out[f] = "";
      } else if (v) out[f] = v;
    }
    return out;
  };
  const timeout = form.timeoutSeconds.trim();
  return {
    text: part("text", form.text),
    transcription:
      form.transcription === "default"
        ? "default"
        : part("transcription", form.transcription),
    // Empty: back to the default. Checked before sending (timeoutProblem).
    timeoutSeconds: timeout ? Number(timeout) : null,
  };
}

function timeoutProblem(value: string) {
  const v = value.trim();
  if (!v) return "";
  const n = Number(v);
  return /^\d+$/.test(v) && n >= 30 && n <= 480
    ? ""
    : tr(
        "The timeout is a whole number of seconds from 30 to 480, or empty for the default (240).",
      );
}

// Whether the server maps host.docker.internal (LICTORY_HOST_MODEL_SERVER).
const HostModelServer = createContext(false);

const looksLocal = (url: string | undefined) =>
  !!url && /\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:|\/|$)/i.test(url);

const message = (e: unknown) =>
  e instanceof Error ? e.message : tr("Something went wrong. Try again.");

export function AiSettings() {
  const { data, error, reload } = useAdminResource<AiSettingsView>("/ai");
  // Outlives the form, which starts over from each saved version.
  const [saved, setSaved] = useState("");
  if (error && !data) return <InlineError>{error}</InlineError>;
  if (!data) return <SettingsSectionSkeleton />;
  return data.editable ? (
    <HostModelServer.Provider value={data.hostModelServer}>
      <AiSettingsForm
        key={data.stored?.version ?? 0}
        view={data}
        saved={saved}
        onSaved={(message) => {
          setSaved(message);
          reload();
        }}
      />
    </HostModelServer.Provider>
  ) : (
    <>
      <AiSettingsReadOnly view={data} />
      {data.text.state === "configured" && (
        <MachineAccess view={data} reload={reload} />
      )}
    </>
  );
}

const machineLabel = msg(
  "Allow agents on machines to use this model at the installation’s expense.",
);
function MachineAccess({
  view,
  reload,
}: {
  view: AiSettingsView;
  reload: () => void;
}) {
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  return (
    <SettingsSection
      title={tr("Agents on machines")}
      icon={<Sparkles />}
      id="ai-machines"
    >
      <SettingsBody>
        <label className="flex items-center justify-between gap-3 text-[13px]">
          {tr(machineLabel)}
          <Switch
            checked={view.machines}
            disabled={saving}
            onCheckedChange={async (machines) => {
              setSaving(true);
              setError(undefined);
              try {
                await adminRequest("/ai/machines", {
                  method: "PUT",
                  body: { machines },
                });
                reload();
              } catch (e) {
                setError(message(e));
              } finally {
                setSaving(false);
              }
            }}
          />
        </label>
        <InlineError>{error}</InlineError>
      </SettingsBody>
    </SettingsSection>
  );
}
function Current({
  text,
  dictation,
}: {
  text: Described;
  dictation: Described;
}) {
  return (
    <div className="divide-y divide-border text-[13px]">
      {(
        [
          [tr("Language model"), text, Sparkles],
          [tr("Dictation"), dictation, Mic],
        ] as const
      ).map(([label, d, Icon]) => (
        <div
          key={label}
          className="grid gap-1 px-5 py-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-4"
        >
          <p className="flex items-center gap-2 text-muted-foreground">
            <Icon aria-hidden className="size-4" strokeWidth={1.75} />
            {label}
          </p>
          {d.state === "configured" ? (
            <div>
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {trServer(d.label)}
                <Badge tone="neutral">
                  {d.hosting === "self-hosted"
                    ? tr("Your own server")
                    : tr("Cloud")}
                </Badge>
                {d.mode && (
                  <Badge tone="neutral">
                    {d.mode === "realtime" ? tr("Live") : tr("Recorded clips")}
                  </Badge>
                )}
              </p>
              <p className="mt-0.5 leading-5 text-muted-foreground">
                <span className="font-mono text-xs">
                  {d.model || tr("default model")}
                </span>{" "}
                · <span className="font-mono text-xs">{d.endpoint}</span>
                {" · "}
                {!d.authenticated
                  ? tr("no key")
                  : d.keySetting
                    ? tr("key from {setting}", { setting: d.keySetting })
                    : tr("with a key")}
              </p>
            </div>
          ) : (
            <p className="font-medium">
              {d.state === "invalid"
                ? tr("Misconfigured")
                : d === text
                  ? tr("Not connected")
                  : tr("No dictation")}
              {d.state === "invalid" && (
                <span className="mt-0.5 block leading-5 font-normal text-muted-foreground">
                  {d.problems.map(trServer).join(" ")}
                </span>
              )}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function AiSettingsReadOnly({ view }: { view: AiSettingsView }) {
  return (
    <>
      <SettingsSection
        id="ai-provider"
        icon={<Lock />}
        title={tr("AI providers")}
        description={
          view.source === "environment"
            ? tr(
                "Set in the server's environment, which overrides this console.",
              )
            : tr(
                "The operator turned off AI configuration in this console (LICTORY_AI_CONSOLE=false).",
              )
        }
        action={<CheckButton />}
        footer={
          <>
            {rich(
              "Change them on the server: {setup} or {set}. Remove every LICTORY_AI_* and OPENAI_API_KEY setting to manage them here.",
              {
                setup: <code className="font-mono">sudo lictory ai setup</code>,
                set: (
                  <code className="font-mono">
                    sudo lictory config set LICTORY_AI_…
                  </code>
                ),
              },
            )}
          </>
        }
      >
        <Current text={view.text} dictation={view.dictation} />
        <Notices view={view} />
      </SettingsSection>
      <CheckResult />
    </>
  );
}

function Notices({ view }: { view: AiSettingsView }) {
  if (!view.problems.length && !view.warnings.length) return null;
  return (
    <div className="space-y-2 border-t border-border px-5 py-3" role="status">
      {[...view.problems, ...view.warnings].map((text) => (
        <p
          key={text}
          className="flex gap-2 rounded-lg border border-warning/30 bg-warning/8 px-3 py-2 text-[13px] leading-5"
        >
          <CircleAlert
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-amber-600"
          />
          {trServer(text)}
        </p>
      ))}
    </div>
  );
}

// The check of what is configured now, shared by both views.
let lastReport: { report?: AiCheckReport; error?: string } = {};
const listeners = new Set<() => void>();
function useLastReport() {
  const [, rerender] = useState(0);
  useEffect(() => {
    const update = () => rerender((n) => n + 1);
    listeners.add(update);
    return () => void listeners.delete(update);
  }, []);
  return lastReport;
}
function publish(next: typeof lastReport) {
  lastReport = next;
  listeners.forEach((l) => l());
}

function CheckButton({ label }: { label?: string }) {
  const [checking, setChecking] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={checking}
      onClick={async () => {
        setChecking(true);
        try {
          publish({
            report: await adminRequest<AiCheckReport>("/ai/check", {
              method: "POST",
              body: {},
            }),
          });
        } catch (e) {
          publish({ error: message(e) });
        } finally {
          setChecking(false);
        }
      }}
    >
      {checking ? tr("Checking…") : (label ?? tr("Check connection"))}
    </Button>
  );
}

function CheckResult({ report: given }: { report?: AiCheckReport }) {
  const last = useLastReport();
  const report = given ?? last.report;
  if (!report && !last.error) return null;
  return (
    <div
      className="space-y-2 rounded-xl bg-card px-5 py-4 text-[13px] shadow-(--shadow-border)"
      role="status"
      aria-label={tr("Connection check")}
    >
      {!given && <InlineError>{last.error}</InlineError>}
      {report && <Report report={report} />}
    </div>
  );
}

const checkNames: Record<string, Message> = {
  "structured-output": msg("Structured output"),
  "streamed-tool-call": msg("Streamed tool call"),
  "tool-result": msg("Answer after a tool result"),
  dictation: msg("Dictation"),
};

function Report({ report }: { report: AiCheckReport }) {
  const checks = [...report.text.checks, ...report.dictation.checks];
  const problems = [...report.text.problems, ...report.dictation.problems];
  return (
    <>
      {problems.map((p) => (
        <p key={p} className="text-destructive">
          {trServer(p)}
        </p>
      ))}
      {checks.map((c) => (
        <p key={c.id} className="flex gap-2">
          {c.ok ? (
            <CircleCheck
              aria-label={tr("Passed")}
              className="mt-0.5 size-4 shrink-0 text-success"
            />
          ) : (
            <CircleAlert
              aria-label={tr("Failed")}
              className="mt-0.5 size-4 shrink-0 text-amber-600"
            />
          )}
          <span>
            <span className="font-medium">
              {checkNames[c.id] ? tr(checkNames[c.id]!) : c.id}
            </span>{" "}
            <span className="text-muted-foreground">
              {tr("({seconds} s, for {needs})", {
                seconds: (c.ms / 1000).toLocaleString(intlLocale(), {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                  useGrouping: false,
                }),
                needs: trServer(c.needs),
              })}
            </span>
            : {trServer(c.detail)}
          </span>
        </p>
      ))}
      <p className="text-muted-foreground">
        {report.ok
          ? tr("These providers work with Lictory Intelligence.")
          : report.text.state === "disabled"
            ? tr(
                "No installation model is connected. Organizations can choose a shared key in Models.",
              )
            : report.text.state === "invalid"
              ? tr(
                  "Fix the problems above before Lictory Intelligence can use this model.",
                )
              : tr(
                  "Some Lictory Intelligence features will fail with these settings.",
                )}
      </p>
    </>
  );
}

function AiSettingsForm({
  view,
  saved,
  onSaved,
}: {
  view: AiSettingsView;
  saved: string;
  onSaved: (message: string) => void;
}) {
  const initial = useMemo<Form>(
    () => ({
      text: fromStored(view.stored?.text),
      transcription:
        view.stored?.transcription === "default" || !view.stored
          ? "default"
          : fromStored(view.stored.transcription),
      timeoutSeconds: view.stored?.timeoutSeconds
        ? String(view.stored.timeoutSeconds)
        : "",
    }),
    [view],
  );
  const [machines, setMachines] = useState(view.machines);
  const [form, setForm] = useState<Form>(initial);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(saved);
  const [report, setReport] = useState<AiCheckReport>();

  const storedSet = (part: Part, field: AiField) => {
    const stored = view.stored?.[part];
    const current = form[part];
    return (
      typeof stored === "object" &&
      stored !== null &&
      typeof current === "object" &&
      current !== null &&
      stored.provider === current.provider &&
      stored[`${field}Set`] === true &&
      !removed.has(`${part}.${field}`)
    );
  };
  const update = (part: Part, values: Values | null | "default") => {
    setForm((f) => ({ ...f, [part]: values }));
    setDone("");
    setReport(undefined);
  };

  const run = async (kind: "test" | "save") => {
    setBusy(kind);
    setError("");
    setDone("");
    const invalid = timeoutProblem(form.timeoutSeconds);
    if (invalid) {
      setError(invalid);
      setBusy(null);
      return;
    }
    try {
      const body = toInput(form, removed);
      if (kind === "test")
        setReport(
          await adminRequest<AiCheckReport>("/ai/test", {
            method: "POST",
            body,
          }),
        );
      else {
        await adminRequest("/ai", {
          method: "PUT",
          body: { ...body, machines },
        });
        onSaved(tr("Saved. Takes effect within seconds."));
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <SettingsSection
        id="ai-provider"
        icon={<Sparkles />}
        title={tr("Language model")}
        description={tr(
          "The default for Litto, reviews and agents in Lictory. Organizations can choose a shared key instead.",
        )}
      >
        <ProviderEditor
          values={form.text}
          onChange={(v) => update("text", v)}
          storedSet={(f) => storedSet("text", f)}
          onRemove={(f) => setRemoved((r) => new Set(r).add(`text.${f}`))}
        />
        <SettingsBody className="border-t">
          <label className="flex items-center gap-2.5 text-[13px]">
            <Checkbox
              checked={machines}
              onCheckedChange={(checked) => setMachines(checked === true)}
            />
            {tr(machineLabel)}
          </label>
        </SettingsBody>
      </SettingsSection>
      <SettingsSection
        id="ai-dictation"
        icon={<Mic />}
        title={tr("Dictation")}
        description={tr(
          "Live dictation streams from the browser to OpenAI; other providers get short clips through this server, which keeps nothing.",
        )}
      >
        <DictationEditor
          form={form}
          onChange={(v) => update("transcription", v)}
          storedSet={(f) => storedSet("transcription", f)}
          onRemove={(f) =>
            setRemoved((r) => new Set(r).add(`transcription.${f}`))
          }
        />
      </SettingsSection>
      <SettingsSection
        id="ai-advanced"
        icon={<Server />}
        title={tr("Requests")}
      >
        <SettingsBody className="text-[13px]">
          <label className="block max-w-xs">
            <span className="font-medium">{tr("Timeout (seconds)")}</span>
            <Input
              inputMode="numeric"
              className="mt-1.5 h-9 rounded-lg text-sm"
              placeholder={tr("Default: 240")}
              value={form.timeoutSeconds}
              onChange={(e) =>
                setForm((f) => ({ ...f, timeoutSeconds: e.target.value }))
              }
            />
            <span className="mt-1 block text-xs text-muted-foreground">
              {tr("Per structured call, retries included. 30 to 480.")}
            </span>
          </label>
        </SettingsBody>
      </SettingsSection>
      <div className="sticky bottom-0 z-10 -mx-1 space-y-3 rounded-xl bg-background/95 px-1 py-3 backdrop-blur">
        <InlineError>{error}</InlineError>
        {done && (
          <p className="flex gap-2 text-[13px] text-success" role="status">
            <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
            {done}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => void run("save")}
            disabled={busy !== null || !form.text}
          >
            {busy === "save" ? tr("Saving…") : tr("Save")}
          </Button>
          <Button
            variant="outline"
            onClick={() => void run("test")}
            disabled={busy !== null || !form.text}
          >
            {busy === "test" ? tr("Testing…") : tr("Test before saving")}
          </Button>
          <CheckButton label={tr("Check what is saved")} />
          {view.stored?.updatedAt && (
            <span className="text-xs text-muted-foreground">
              {tr("Saved {date}", {
                date: absoluteTime(view.stored.updatedAt),
              })}
            </span>
          )}
        </div>
      </div>
      {report && (
        <div
          className="space-y-2 rounded-xl bg-card px-5 py-4 text-[13px] shadow-(--shadow-border)"
          role="status"
          aria-label={tr("Test result")}
        >
          <Report report={report} />
        </div>
      )}
      <CheckResult />
      <Notices view={view} />
    </>
  );
}

function ProviderSelect({
  part,
  value,
  onChange,
  extra,
  placeholder,
}: {
  part: Part;
  value: string;
  onChange: (provider: string) => void;
  extra?: ReactNode;
  placeholder?: string;
}) {
  const ids =
    part === "text"
      ? (textProviderIds as readonly string[])
      : (transcriptionProviderIds as readonly string[]);
  const groups = (["cloud", "self-hosted"] as const).map((hosting) => ({
    hosting,
    ids: ids.filter((id) => specOf(part, id)?.hosting === hosting),
  }));
  return (
    <DropdownSelect
      aria-label={
        part === "text"
          ? tr("Language model provider")
          : tr("Dictation provider")
      }
      className="mt-1.5 w-full max-w-sm"
      value={value}
      onValueChange={onChange}
      placeholder={placeholder}
    >
      {extra}
      {groups.map((g) =>
        g.ids.map((id) => (
          <DropdownSelectOption key={id} value={id}>
            {tr(specOf(part, id)!.label)}
            {g.hosting === "self-hosted" ? ` · ${tr("your own server")}` : ""}
          </DropdownSelectOption>
        )),
      )}
    </DropdownSelect>
  );
}

// The language model: required, so there is no "none". A fresh instance
// starts with nothing chosen.
function ProviderEditor({
  values,
  onChange,
  storedSet,
  onRemove,
}: {
  values: Values | null;
  onChange: (values: Values) => void;
  storedSet: (field: AiField) => boolean;
  onRemove: (field: AiField) => void;
}) {
  return (
    <SettingsBody className="space-y-4 text-[13px]">
      <div>
        <span className="block font-medium">{tr("Provider")}</span>
        <ProviderSelect
          part="text"
          value={values?.provider ?? ""}
          placeholder={tr("Choose a provider")}
          onChange={(provider) => onChange({ provider })}
        />
      </div>
      {values && (
        <Fields
          part="text"
          values={values}
          onChange={onChange}
          storedSet={storedSet}
          onRemove={onRemove}
        />
      )}
    </SettingsBody>
  );
}

function DictationEditor({
  form,
  onChange,
  storedSet,
  onRemove,
}: {
  form: Form;
  onChange: (values: Values | null | "default") => void;
  storedSet: (field: AiField) => boolean;
  onRemove: (field: AiField) => void;
}) {
  const value =
    form.transcription === "default"
      ? "default"
      : (form.transcription?.provider ?? "none");
  const textVendor = form.text
    ? specOf("text", form.text.provider)?.vendor
    : undefined;
  const values =
    typeof form.transcription === "object" ? form.transcription : null;
  // Self-hosted servers are separate machines: they share nothing.
  const shared =
    values &&
    textVendor !== "self-hosted" &&
    specOf("transcription", values.provider)?.vendor === textVendor;
  return (
    <SettingsBody className="space-y-4 text-[13px]">
      <div>
        <span className="block font-medium">{tr("Provider")}</span>
        <ProviderSelect
          part="transcription"
          value={value}
          onChange={(provider) =>
            onChange(
              provider === "none"
                ? null
                : provider === "default"
                  ? "default"
                  : { provider },
            )
          }
          extra={
            <>
              <DropdownSelectOption value="default">
                {tr("Automatic (live OpenAI when text uses OpenAI)")}
              </DropdownSelectOption>
              <DropdownSelectOption value="none">
                {tr("No dictation")}
              </DropdownSelectOption>
            </>
          }
        />
      </div>
      {values && (
        <>
          {shared && (
            <p className="text-muted-foreground">
              {tr(
                "Same vendor as the language model: empty fields use its key and settings.",
              )}
            </p>
          )}
          <Fields
            part="transcription"
            values={values}
            onChange={(v) => onChange(v)}
            storedSet={storedSet}
            onRemove={onRemove}
            optionalKey={Boolean(shared)}
          />
        </>
      )}
    </SettingsBody>
  );
}

function Fields({
  part,
  values,
  onChange,
  storedSet,
  onRemove,
  optionalKey,
}: {
  part: Part;
  values: Values;
  onChange: (values: Values) => void;
  storedSet: (field: AiField) => boolean;
  onRemove: (field: AiField) => void;
  optionalKey?: boolean;
}) {
  const hostModelServer = useContext(HostModelServer);
  const spec = specOf(part, values.provider);
  if (!spec) return null;
  const id = `${part}-${values.provider}`;
  const set = (field: AiField, value: string) =>
    onChange({ ...values, [field]: value });
  return (
    <>
      {(spec.note ?? spec.keysUrl) && (
        <p className="leading-5 text-muted-foreground">
          {spec.note && tr(spec.note)}{" "}
          {spec.keysUrl && (
            <a
              className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline"
              href={spec.keysUrl}
              target="_blank"
              rel="noreferrer"
            >
              {tr("Get a key")}
              <ExternalLink aria-hidden className="size-3" />
            </a>
          )}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {editableFields
          .filter((f) => spec.fields[f])
          .map((f) => {
            const need =
              optionalKey && f === "apiKey" ? "optional" : spec.fields[f];
            const label = `${tr(aiFieldLabels[f])}${need === "optional" ? ` ${tr("(optional)")}` : ""}`;
            if (f === "structuredOutput")
              return (
                <div key={f}>
                  <span className="font-medium">{label}</span>
                  <DropdownSelect
                    aria-label={tr(aiFieldLabels[f])}
                    className="mt-1.5 w-full"
                    value={values[f] ?? "json-schema"}
                    onValueChange={(v) => set(f, v)}
                  >
                    <DropdownSelectOption value="json-schema">
                      {tr("JSON schema (response_format)")}
                    </DropdownSelectOption>
                    <DropdownSelectOption value="json-object">
                      {tr("JSON mode, schema in the instructions")}
                    </DropdownSelectOption>
                  </DropdownSelect>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {tr(
                      "JSON mode for servers or models that ignore JSON schemas.",
                    )}
                  </span>
                </div>
              );
            const secret = isSecret(f);
            const stored = secret && storedSet(f);
            const wide = f === "apiKey" || f === "baseUrl";
            return (
              <div key={f} className={wide ? "sm:col-span-2" : undefined}>
                <span className="flex items-center gap-2 font-medium">
                  <label htmlFor={`${id}-${f}`}>{label}</label>
                  {stored && (
                    <>
                      <Badge tone="neutral">{tr("Stored")}</Badge>
                      <button
                        type="button"
                        aria-label={tr("Remove the stored {field}", {
                          field: tr(aiFieldLabels[f]).replace(
                            /^[A-Z][a-z]/,
                            (c) => c.toLowerCase(),
                          ),
                        })}
                        className="text-xs font-normal text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                        onClick={() => onRemove(f)}
                      >
                        {tr("Remove")}
                      </button>
                    </>
                  )}
                </span>
                <Input
                  id={`${id}-${f}`}
                  className="mt-1.5 h-9 rounded-lg font-mono text-sm"
                  type={secret ? "password" : "text"}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    stored
                      ? tr("Stored. Type to replace.")
                      : f === "baseUrl"
                        ? (spec.defaultBaseUrl ?? "https://…")
                        : f === "model"
                          ? (spec.defaultModel ?? spec.models[0] ?? "")
                          : f === "region"
                            ? "us-east-1"
                            : f === "location"
                              ? "us-central1"
                              : f === "apiKey" && spec.vendor === "google-cloud"
                                ? tr("API key, or a service account key's JSON")
                                : ""
                  }
                  value={values[f] ?? ""}
                  onChange={(e) => set(f, e.target.value)}
                />
                {f === "model" && (
                  <>
                    <Popover
                      width={280}
                      trigger={(props) => (
                        <Button
                          {...props}
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="mt-1"
                        >
                          {tr("Choose a suggested model")}
                        </Button>
                      )}
                    >
                      <Picker
                        title={tr("Suggested models")}
                        searchable
                        options={spec.models.map((m) => ({
                          value: m,
                          label: m,
                        }))}
                        value={values[f] ?? ""}
                        onSelect={(value) => set(f, value)}
                      />
                    </Popover>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {tr(spec.modelHint)}
                    </span>
                  </>
                )}
                {f === "baseUrl" &&
                  !hostModelServer &&
                  (values.baseUrl ?? spec.defaultBaseUrl ?? "").includes(
                    "host.docker.internal",
                  ) && (
                    <span className="mt-1 flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                      <CircleAlert
                        aria-hidden
                        className="mt-0.5 size-3.5 shrink-0"
                      />
                      <span>
                        {rich(
                          "A server on this machine: set {setting} on the server first ({command}), and let the model server listen on 0.0.0.0.",
                          {
                            setting: (
                              <code className="font-mono">
                                LICTORY_HOST_MODEL_SERVER=true
                              </code>
                            ),
                            command: (
                              <code className="font-mono">
                                sudo lictory config set
                                LICTORY_HOST_MODEL_SERVER=true
                              </code>
                            ),
                          },
                        )}
                      </span>
                    </span>
                  )}
                {f === "baseUrl" && looksLocal(values.baseUrl) && (
                  <span className="mt-1 flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <CircleAlert
                      aria-hidden
                      className="mt-0.5 size-3.5 shrink-0"
                    />
                    {tr(
                      "Inside a container, localhost is the container itself. For a server on the same machine use host.docker.internal.",
                    )}
                  </span>
                )}
              </div>
            );
          })}
      </div>
    </>
  );
}
