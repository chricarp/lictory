import { absoluteTime } from "@lictory/core/lib/work-items";
import { useCallback, useEffect, useState } from "react";
import { Download, PackageOpen } from "lucide-react";
import type { ExportSummaryView } from "@lictory/core/export/types";
import { callCapability } from "@lictory/core/capabilities/client";
import { Button } from "@lictory/ui/button";
import { Badge } from "@lictory/ui/primitives";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  ReadOnlyNotice,
  SettingsBody,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  errorText,
  intlLocale,
  msg,
  tr,
  trc,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";

type Listing = { exports: ExportSummaryView[]; retentionDays: number };

const date = absoluteTime;

function bytes(size: number) {
  const fixed = (n: number, digits: number) =>
    n.toLocaleString(intlLocale(), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      useGrouping: false,
    });
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${fixed(size / 1024, 1)} KB`;
  if (size < 1024 ** 3) return `${fixed(size / 1024 ** 2, 1)} MB`;
  return `${fixed(size / 1024 ** 3, 2)} GB`;
}

const statusLabel: Record<ExportSummaryView["status"], Message> = {
  queued: msg("Queued", "feminine"),
  running: msg("Preparing", "feminine"),
  ready: msg("Ready", "feminine"),
  failed: msg("Failed", "feminine"),
  expired: msg("Expired", "feminine"),
};

// Organization data export for administrators: start an export, watch it
// finish in the background, download the archive while it is kept.
export function OrganizationExport() {
  const { isAdmin, organization } = useWorkspace();
  if (!isAdmin)
    return (
      <ReadOnlyNotice>
        {tr("Only organization administrators can export data.")}
      </ReadOnlyNotice>
    );
  return <Exports organizationId={organization.id} />;
}

// Also shown to owners on the page of an organization scheduled for
// deletion, outside the (locked) workspace.
export function Exports({ organizationId }: { organizationId: string }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    try {
      setListing(
        await callCapability<Listing>("listOrganizationExports", {
          organizationId,
        }),
      );
    } catch (e) {
      setError(errorText(e, tr("Could not load exports.")));
    }
  }, [organizationId]);

  const active = listing?.exports.some(
    (e) => e.status === "queued" || e.status === "running",
  );
  useEffect(() => {
    let current = true;
    callCapability<Listing>("listOrganizationExports", {
      organizationId,
    })
      .then((result) => current && setListing(result))
      .catch(
        (e: unknown) =>
          current && setError(errorText(e, tr("Could not load exports."))),
      );
    return () => {
      current = false;
    };
  }, [organizationId]);
  // While an export is being prepared, check back now and then.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void load(), 5_000);
    return () => clearInterval(timer);
  }, [active, load]);

  const start = async () => {
    setPending(true);
    setError("");
    try {
      await callCapability("requestOrganizationExport", {
        organizationId,
      });
      await load();
    } catch (e) {
      setError(errorText(e, tr("The export did not start.")));
    } finally {
      setPending(false);
    }
  };

  return (
    <SettingsSection
      id="export"
      icon={<PackageOpen />}
      title={tr("Data export")}
      action={
        <Button
          size="sm"
          variant="secondary"
          disabled={pending || active}
          onClick={() => void start()}
        >
          {active ? tr("Export in progress") : tr("Export data")}
        </Button>
      }
      footer={tr(
        "A .tar.gz of JSON Lines files, a work item CSV and attachments. Downloadable for {retentionDays} days. It contains only the projects the person exporting can see.",
        { retentionDays: listing?.retentionDays ?? 7 },
      )}
    >
      {error && (
        <SettingsBody className="py-2">
          <InlineError>{error}</InlineError>
        </SettingsBody>
      )}
      {listing === null ? (
        !error && (
          <p className="px-5 py-6 text-center text-[13px] text-muted-foreground">
            {tr("Loading…")}
          </p>
        )
      ) : (
        <SettingsList
          isEmpty={listing.exports.length === 0}
          empty={tr("No exports")}
        >
          {listing.exports.map((e) => (
            <div
              key={e.id}
              data-testid="organization-export"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-[13px]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{date(e.createdAt)}</span>
                  <Badge tone={e.status === "failed" ? "danger" : undefined}>
                    {trc("feminine", statusLabel[e.status])}
                  </Badge>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {[
                    tr("Requested by {name}", {
                      name: e.requestedBy.name ?? tr("a former member"),
                    }),
                    e.status === "ready" && e.size !== null && bytes(e.size),
                    e.status === "ready" &&
                      e.expiresAt &&
                      tr("Available until {time}", { time: date(e.expiresAt) }),
                    e.error && trServer(e.error),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {e.status === "ready" && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    window.location.assign(
                      `/api/organizations/${encodeURIComponent(organizationId)}/exports/${encodeURIComponent(e.id)}/archive`,
                    )
                  }
                >
                  <Download className="size-3.5" /> {tr("Download")}
                </Button>
              )}
            </div>
          ))}
        </SettingsList>
      )}
    </SettingsSection>
  );
}
