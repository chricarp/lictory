import { useState } from "react";
import { useRouter } from "@lictory/platform/lib/navigation";
import { Building2, TriangleAlert } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { authClient } from "@lictory/platform/lib/auth-client";
import {
  ACCEPT_LOGO,
  MAX_LOGO_SIZE,
  type LogoKind,
} from "@lictory/core/branding/logo";
import {
  brandPalette,
  normalizeBrandColor,
} from "@lictory/core/branding/color";
import { callCapability } from "@lictory/core/capabilities/client";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { LogoMark } from "@lictory/ui/logo";
import { OrganizationMark } from "@lictory/platform/components/workspace/organization-logo";
import {
  OrganizationHandleField,
  useOrganizationHandle,
} from "@lictory/platform/components/workspace/organization-handle-field";
import { organizationHandleError } from "@lictory/core/lib/organization-handles";
import { paths } from "@lictory/core/lib/paths";
import { OrganizationPartsSettings } from "@lictory/platform/components/settings/org-parts";
import { APP_VERSION } from "@lictory/core/lib/app-version";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  LearnMore,
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  errorText,
  msg,
  tr,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";

export function OrganizationGeneral() {
  const { organization, isAdmin } = useWorkspace();
  return (
    <SettingsSection id="general" icon={<Building2 />} title={tr("General")}>
      <SettingsBody>
        {isAdmin ? (
          <RenameOrganization
            name={organization.name}
            onRename={async (name) => {
              const result = await authClient.organization.update({
                organizationId: organization.id,
                data: { name },
              });
              if (result.error) throw new Error(result.error.message);
            }}
          />
        ) : (
          <dl className="grid gap-1 text-[13px]">
            <dt className="text-xs text-muted-foreground">
              {tr("Organization name")}
            </dt>
            <dd className="font-medium">{organization.name}</dd>
          </dl>
        )}
        {isAdmin ? (
          <ChangeOrganizationHandle key={organization.slug} />
        ) : (
          <dl className="mt-4 grid gap-1 text-[13px]">
            <dt className="text-xs text-muted-foreground">
              {tr("Organization handle")}
            </dt>
            <dd className="font-mono">{organization.slug}</dd>
          </dl>
        )}
        <OrganizationPartsSettings />
        <Branding />
        {/* Support and upgrades ask which release this is; the web app and
            the server ship together in one release. */}
        <dl className="mt-6 grid gap-1 border-t pt-4 text-[13px]">
          <dt className="text-xs text-muted-foreground">
            {tr("Lictory release")}
          </dt>
          <dd className="font-medium tabular-nums" data-release>
            {APP_VERSION ? `v${APP_VERSION}` : tr("Development build")}
          </dd>
        </dl>
      </SettingsBody>
    </SettingsSection>
  );
}

function ChangeOrganizationHandle() {
  const { organization } = useWorkspace();
  const router = useRouter();
  const [value, setValue] = useState(organization.slug);
  const status = useOrganizationHandle(value, organization.slug);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  return (
    <form
      className="mt-5 flex max-w-sm flex-col gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (status.blocked || status.handle === organization.slug) return;
        setError(undefined);
        setPending(true);
        try {
          const result = await authClient.organization.update({
            organizationId: organization.id,
            data: { slug: status.handle },
          });
          if (result.error)
            throw new Error(organizationHandleError(result.error));
          // Cached directory links need the new URL before navigating. A reset
          // also discards stale directory data when there are no item changes.
          router.replace(paths.settings(result.data.slug, "general"));
        } catch (err) {
          setError(errorText(err, tr("Could not change the handle.")));
        } finally {
          setPending(false);
        }
      }}
    >
      <OrganizationHandleField
        value={value}
        onChange={(next) => {
          setValue(next);
          setError(undefined);
        }}
        status={status}
        disabled={pending}
      />
      {/* Said once there is a new handle to save, not before. */}
      {status.handle !== organization.slug && (
        <div
          role="note"
          aria-label={tr("Organization handle warning")}
          className="flex gap-2 rounded-lg border border-warning/25 bg-warning/5 p-3"
        >
          <TriangleAlert
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <p className="text-xs leading-5 font-medium">
            {tr("Existing links will stop working")}
          </p>
        </div>
      )}
      <InlineError>{error}</InlineError>
      <Button
        type="submit"
        size="sm"
        className="self-start"
        disabled={
          pending || status.blocked || status.handle === organization.slug
        }
      >
        {pending ? tr("Saving…") : tr("Save handle")}
      </Button>
    </form>
  );
}

const logoFields: {
  kind: LogoKind;
  label: Message;
  hint: Message;
  upload: Message;
  remove: Message;
  alt: (organization: string) => string;
  preview: string;
}[] = [
  {
    kind: "mark",
    label: msg("Logomark"),
    upload: msg("Upload logomark"),
    remove: msg("Remove logomark"),
    alt: (organization) => tr("{organization} logomark", { organization }),
    hint: msg("Square, at least 64×64"),
    preview: "size-12",
  },
  {
    kind: "full",
    label: msg("Full logo"),
    upload: msg("Upload full logo"),
    remove: msg("Remove full logo"),
    alt: (organization) => tr("{organization} full logo", { organization }),
    hint: msg("Wide, about 6:1. Replaces the name in the sidebar"),
    preview: "h-12 w-48",
  },
  {
    kind: "icon",
    label: msg("Browser icon"),
    upload: msg("Upload browser icon"),
    remove: msg("Remove browser icon"),
    alt: (organization) => tr("{organization} browser icon", { organization }),
    hint: msg("Square, at least 48×48. Defaults to the logomark"),
    preview: "size-12",
  },
];

// Branding is optional; without a logomark the organization's initial is
// used, without a full logo the name is shown as text, and without a browser
// icon the tab shows the logomark or Lictory's icon.
function Branding() {
  const { organization, isAdmin } = useWorkspace();
  const [error, setError] = useState("");
  const [pending, setPending] = useState<LogoKind | null>(null);
  const change = async (kind: LogoKind, file: File | null) => {
    setError("");
    setPending(kind);
    try {
      const response = await fetch(
        `/api/organizations/${encodeURIComponent(organization.id)}/logo/${kind}`,
        file
          ? {
              method: "PUT",
              body: file,
              headers: {
                "Content-Type": file.type || "application/octet-stream",
              },
            }
          : { method: "DELETE" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          body?.error ? trServer(body.error) : tr("The logo was not saved."),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("The logo was not saved."));
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="mt-6 space-y-4 border-t border-border pt-5">
      {logoFields.map((field) => {
        const src = organization.logos[field.kind];
        const inputId = `organization-logo-${field.kind}`;
        return (
          <div key={field.kind} className="flex items-center gap-4">
            <div
              className={cn(
                "grid shrink-0 place-items-center overflow-hidden rounded-lg border border-dashed border-border bg-muted/40 p-1.5",
                field.preview,
              )}
            >
              {src ? (
                <img
                  src={src}
                  alt={field.alt(organization.name)}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                // What people see without one: the fallback, dimmed.
                <LogoFallback kind={field.kind} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">{tr(field.label)}</p>
              <p className="text-xs text-muted-foreground">{tr(field.hint)}</p>
            </div>
            {isAdmin && (
              <div className="flex shrink-0 gap-1.5">
                <input
                  id={inputId}
                  type="file"
                  accept={ACCEPT_LOGO}
                  className="sr-only"
                  aria-label={tr(field.upload)}
                  disabled={pending !== null}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    e.target.value = "";
                    if (file) void change(field.kind, file);
                  }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending !== null}
                  onClick={() => document.getElementById(inputId)?.click()}
                >
                  {pending === field.kind
                    ? tr("Saving…")
                    : src
                      ? tr("Replace")
                      : tr("Upload")}
                </Button>
                {src && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending !== null}
                    aria-label={tr(field.remove)}
                    onClick={() => void change(field.kind, null)}
                  >
                    {tr("Remove")}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
      <p className="text-xs text-muted-foreground">
        {tr("PNG, JPEG or WebP, up to {size} KB.", {
          size: MAX_LOGO_SIZE / 1024,
        })}
      </p>
      <InlineError>{error}</InlineError>
      <BrandColor key={organization.brandColor ?? "default"} />
    </div>
  );
}

// The empty slot shows the fallback each logo has (see Branding above).
function LogoFallback({ kind }: { kind: LogoKind }) {
  const { organization } = useWorkspace();
  return (
    <span
      aria-label={tr("Not set; the default is shown")}
      role="img"
      className="grid place-items-center opacity-60"
    >
      {kind === "full" ? (
        <span className="max-w-40 truncate text-[13px] font-semibold">
          {organization.name}
        </span>
      ) : kind === "mark" || organization.logos.mark ? (
        <OrganizationMark organization={organization} className="size-7" />
      ) : (
        // The application's own browser icon.
        <span className="grid size-7 place-items-center rounded-sm bg-(--lictory-cobalt) text-white">
          <LogoMark className="size-5" />
        </span>
      )}
    </span>
  );
}

const DEFAULT_BRAND_DRAFT = "#1d4ed8";

// One color tints the application and the organization's email. The preview
// shows the shades actually used: a color too pale for light surfaces or too
// dark for dark ones is adjusted until text stays readable.
function BrandColor() {
  const { organization, isAdmin } = useWorkspace();
  const saved = organization.brandColor ?? null;
  const [draft, setDraft] = useState(saved ?? "");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const color = normalizeBrandColor(draft);
  const shown = color ?? saved;
  const save = async (next: string | null) => {
    setError("");
    setPending(true);
    try {
      await callCapability("setOrganizationBrandColor", {
        organizationId: organization.id,
        color: next,
      });
    } catch (e) {
      setError(errorText(e, tr("The brand color was not saved.")));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-4">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-[13px] font-medium">{tr("Brand color")}</p>
          <p className="text-xs text-muted-foreground">
            {tr("Tints buttons, accents and emails.")}{" "}
            <LearnMore page="branding" />
          </p>
        </div>
        {isAdmin ? (
          <form
            className="flex shrink-0 items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (color) void save(color);
              else
                setError(
                  tr(
                    "Enter the color as six hexadecimal digits, for example #1d4ed8.",
                  ),
                );
            }}
          >
            <input
              type="color"
              aria-label={tr("Pick brand color")}
              value={color ?? saved ?? DEFAULT_BRAND_DRAFT}
              onChange={(e) => setDraft(e.target.value)}
              disabled={pending}
              className="size-8 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
            />
            <Input
              aria-label={tr("Brand color")}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={tr("e.g. #1d4ed8")}
              spellCheck={false}
              maxLength={7}
              disabled={pending}
              className="w-36 font-mono"
            />
            <Button
              type="submit"
              size="sm"
              disabled={pending || !draft.trim() || color === saved}
            >
              {pending ? tr("Saving…") : tr("Save color")}
            </Button>
            {saved && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={pending}
                aria-label={tr("Reset brand color")}
                onClick={() => void save(null)}
              >
                {tr("Reset")}
              </Button>
            )}
          </form>
        ) : (
          <p className="shrink-0 font-mono text-[13px]">
            {saved ?? (
              <span className="font-sans text-muted-foreground">
                {tr("Lictory default")}
              </span>
            )}
          </p>
        )}
      </div>
      {shown && <BrandPreview color={shown} />}
      <InlineError>{error}</InlineError>
    </div>
  );
}

function BrandPreview({ color }: { color: string }) {
  const palette = brandPalette(color);
  const same = (tone: string) => tone.toLowerCase() === color.toLowerCase();
  const light = palette.light.color;
  const dark = palette.dark.color;
  const adjusted = same(light)
    ? same(dark)
      ? null
      : tr("Shown as {dark} on dark surfaces for contrast.", { dark })
    : same(dark)
      ? tr("Shown as {light} on light surfaces for contrast.", { light })
      : tr(
          "Shown as {light} on light surfaces and {dark} on dark surfaces for contrast.",
          { light, dark },
        );
  const tones = [
    {
      name: tr("Light"),
      ink: "#0c0e16",
      surface: "#ffffff",
      tone: palette.light,
    },
    {
      name: tr("Dark"),
      ink: "#f1f2f6",
      surface: "#13161f",
      tone: palette.dark,
    },
  ];
  return (
    <div
      className="flex flex-wrap gap-2"
      role="group"
      aria-label={tr("Brand color preview")}
    >
      {tones.map(({ name, ink, surface, tone }) => (
        <div
          key={surface}
          className="flex items-center gap-3 rounded-lg border border-border px-3 py-2"
          style={{ backgroundColor: surface }}
        >
          <span
            className="rounded-md px-3 py-1 text-xs font-medium"
            style={{ backgroundColor: tone.color, color: tone.foreground }}
          >
            {tr("Button")}
          </span>
          <span
            className="inline-flex items-center gap-1.5 text-xs font-medium"
            style={{ color: ink }}
          >
            <Building2
              aria-hidden
              className="size-4"
              style={{ color: tone.color }}
            />
            {name}
          </span>
        </div>
      ))}
      {adjusted && (
        <p className="basis-full text-xs text-muted-foreground">{adjusted}</p>
      )}
    </div>
  );
}

function RenameOrganization({
  name,
  onRename,
}: {
  name: string;
  onRename: (name: string) => Promise<void>;
}) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(undefined);
        setPending(true);
        try {
          await onRename(value.trim());
        } catch (err) {
          setError(errorText(err, tr("Could not rename.")));
        } finally {
          setPending(false);
        }
      }}
    >
      <label className="block text-[13px] font-medium">
        {tr("Organization name")}
        <div className="mt-1.5 flex gap-2">
          <Input
            className="h-8 max-w-sm rounded-md text-sm"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
          />
          <Button
            type="submit"
            disabled={pending || !value.trim() || value.trim() === name}
          >
            {pending ? tr("Saving…") : tr("Rename")}
          </Button>
        </div>
      </label>
      <InlineError>{error}</InlineError>
    </form>
  );
}
