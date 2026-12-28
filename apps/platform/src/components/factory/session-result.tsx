import { imageType } from "@lictory/machine-protocol/files";
import type { sessionResult } from "@lictory/core/factory/machines/results";
import { Button } from "@lictory/ui/button";
import {
  QueryState,
  useSettingsQuery,
} from "@lictory/platform/components/settings/factory-fields";
import { PatchView } from "@lictory/platform/components/code/patch-view";
import { tr } from "@lictory/core/i18n/text";

export function SessionResult({
  sessionId,
  attachmentsFor,
}: {
  sessionId: string;
  attachmentsFor?: string;
}) {
  const query = useSettingsQuery<Awaited<ReturnType<typeof sessionResult>>>(
    "getAgentSessionResult",
    { sessionId },
  );
  if (!query.data) return attachmentsFor ? null : <QueryState query={query} />;
  const { change: saved, files, mayPublish } = query.data;
  // The first checkpoint is the code as the agent found it.
  const change = saved?.files.length || saved?.truncated ? saved : null;
  const attachments = files.length > 0 && (
    <section
      aria-label={tr("Files from the agent")}
      className="space-y-3 text-[13px]"
    >
      {files.map((f) =>
        imageType(f.name) ? (
          <a
            key={f.id}
            href={f.path}
            target="_blank"
            rel="noreferrer"
            className="block"
          >
            <img
              loading="lazy"
              src={f.path}
              alt={f.name}
              className="max-h-96 max-w-full rounded-xl border object-contain"
            />
          </a>
        ) : (
          <a
            key={f.id}
            href={f.path}
            className="block wrap-anywhere underline"
            download={f.name}
          >
            {f.name}
          </a>
        ),
      )}
    </section>
  );
  if (attachmentsFor)
    return saved?.head === attachmentsFor ? attachments : null;
  return (
    <section
      className="mx-auto max-w-4xl space-y-3 py-5 text-[13px]"
      aria-label={tr("Saved work")}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">
          {change?.live
            ? tr("Latest checkpoint")
            : mayPublish
              ? tr("Unpublished changes")
              : change
                ? tr("Saved changes")
                : tr("No changes yet")}
          {change && (
            <span className="ml-2 font-mono text-xs text-muted-foreground">
              {change.head.slice(0, 8)}
            </span>
          )}
        </h2>
        <Button size="sm" variant="ghost" onClick={query.reload}>
          {tr("Refresh")}
        </Button>
      </div>
      {!change && (
        <p className="text-muted-foreground">
          {tr("The agent’s work appears here when the machine saves it.")}
        </p>
      )}
      {change?.files.map((f) => (
        <div key={f.path} className="overflow-hidden rounded-xl border">
          <div className="flex flex-wrap gap-2 bg-muted/40 px-3 py-2 text-xs">
            <code className="mr-auto min-w-0 wrap-anywhere">{f.path}</code>
            <span className="text-success">+{f.additions}</span>
            <span className="text-destructive">−{f.deletions}</span>
          </div>
          {f.patch ? (
            <PatchView
              label={tr("Changes to {path}", { path: f.path })}
              patch={f.patch}
            />
          ) : (
            <p className="p-3 text-xs text-muted-foreground">
              {tr("No preview for this file.")}
            </p>
          )}
        </div>
      ))}
      {change?.truncated && <p>{tr("Some changes are too large to show.")}</p>}
      {attachments}
    </section>
  );
}
