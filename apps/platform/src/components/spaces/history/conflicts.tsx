import { useId, useMemo, useState } from "react";
import type { PageNode } from "@lictory/core/spaces/document/canonical";
import {
  pageMergeResolutionSchema,
  type Command,
} from "@lictory/core/contracts/protocol";
import { markdownToDocument } from "@lictory/core/spaces/document/from-markdown";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Textarea } from "@ui-sdk/react/textarea";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { PageReader } from "@lictory/platform/components/spaces/editor/document";
import {
  Dialog,
  RadioDot,
  radioClass,
} from "@lictory/platform/components/spaces/dialog";
import { useMergePreview } from "./preview";
import { ActionError, field, useHistoryAction } from "./shared";
import { errorText, msg, tr } from "@lictory/core/i18n/text";

type Resolutions = Extract<Command, { type: "syncPageBranch" }>["resolutions"];
const sideLabels = {
  base: { title: msg("Base"), content: msg("base conflict content") },
  ours: { title: msg("Ours"), content: msg("ours conflict content") },
  theirs: { title: msg("Theirs"), content: msg("theirs conflict content") },
};
const choiceLabels = {
  ours: msg("Use ours"),
  theirs: msg("Use theirs"),
  both: msg("Use both"),
  manual: msg("Edit manually"),
};
export function ConflictResolution({
  branchId,
  fromBranchId,
  onClose,
}: {
  branchId: string;
  fromBranchId?: string;
  onClose: () => void;
}) {
  const { preview, error, reload } = useMergePreview({
    branchId,
    fromBranchId,
  });
  const action = useHistoryAction();
  const legendId = useId();
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [manual, setManual] = useState<Record<string, string>>({});
  const [parseError, setParseError] = useState("");
  const submit = () => {
    if (!preview) return;
    const resolutions: Resolutions = {};
    try {
      for (const c of preview.conflicts) {
        const choice = choices[c.id];
        if (!choice) return;
        resolutions[c.id] = pageMergeResolutionSchema.parse(
          choice === "manual"
            ? c.kind === "title"
              ? { title: manual[c.id] ?? "" }
              : { manual: markdownToDocument(manual[c.id] ?? "").content ?? [] }
            : choice,
        );
      }
      setParseError("");
      void action.run(
        {
          type: "syncPageBranch",
          branchId,
          fromBranchId: preview.theirs.branchId,
          expectedHead: preview.ours.headCommitId,
          expectedTargetHead: preview.theirs.headCommitId,
          resolutions,
        },
        onClose,
      );
    } catch (e) {
      setParseError(errorText(e, tr("Check the manual resolution.")));
    }
  };
  return (
    <Dialog
      title={tr("Sync branch / resolve conflicts")}
      description={tr(
        "Ours is your branch; theirs is the target. Creates a commit and restarts the live draft.",
      )}
      width="max-w-3xl"
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => {
              setChoices({});
              setManual({});
              reload();
            }}
          >
            {tr("Reload preview")}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            disabled={
              !preview ||
              preview.alreadyUpToDate ||
              action.pending ||
              preview.conflicts.some((c) => !choices[c.id])
            }
          >
            {tr("Sync branch")}
          </Button>
        </>
      }
    >
      <ActionError error={error || action.error || parseError} />
      {action.error && (
        <p className="text-sm">
          {tr("If either head moved, reload the preview before trying again.")}
        </p>
      )}
      {!preview && !error && (
        <p role="status">{tr("Loading merge preview…")}</p>
      )}
      {preview?.alreadyUpToDate && (
        <p>{tr("Your branch already includes the target version.")}</p>
      )}
      {preview && !preview.conflicts.length && !preview.alreadyUpToDate && (
        <p>
          {tr("No conflicts. Sync {source} into {target}.", {
            source: preview.theirs.name,
            target: preview.ours.name,
          })}
        </p>
      )}
      <div className="space-y-4">
        {preview?.conflicts.map((c, index) => (
          <fieldset
            key={c.id}
            className="min-w-0 space-y-3 rounded-xl border p-3"
          >
            <legend id={`${legendId}-${index}`} className="px-1 font-medium">
              {c.kind === "title"
                ? tr("Title conflict")
                : tr("Content conflict {index}", { index: index + 1 })}
            </legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {(["base", "ours", "theirs"] as const).map((side) => (
                <section
                  key={side}
                  className="min-w-0 overflow-x-auto rounded-lg bg-muted p-2"
                >
                  <h3 className="mb-2 text-xs font-semibold">
                    {tr(sideLabels[side].title)}
                  </h3>
                  {c.kind === "title" ? (
                    <p className="text-sm">{c[side]}</p>
                  ) : (
                    <ConflictSide
                      json={c[side].json}
                      label={tr(sideLabels[side].content)}
                    />
                  )}
                </section>
              ))}
            </div>
            <RadioGroup<string>
              value={choices[c.id] ?? null}
              onValueChange={(choice) => {
                if (choice !== null)
                  setChoices((v) => ({ ...v, [c.id]: choice }));
              }}
              aria-labelledby={`${legendId}-${index}`}
              className="flex flex-row flex-wrap gap-3"
            >
              {[
                "ours" as const,
                "theirs" as const,
                ...(c.kind === "title" ? [] : ["both" as const]),
                "manual" as const,
              ].map((choice) => (
                <label
                  key={choice}
                  className="flex items-center gap-1.5 text-sm"
                >
                  <Radio
                    value={choice}
                    className={cn(radioClass, "focus-ring outline-none")}
                  >
                    <RadioDot />
                  </Radio>
                  {tr(choiceLabels[choice])}
                </label>
              ))}
            </RadioGroup>
            {choices[c.id] === "manual" && (
              <label className="block text-sm">
                {c.kind === "title"
                  ? tr("Resolved title")
                  : tr("Resolved content (Markdown converted to page blocks)")}
                <Textarea
                  className={`${field} mt-1 min-h-24`}
                  value={manual[c.id] ?? ""}
                  onChange={(e) =>
                    setManual((v) => ({ ...v, [c.id]: e.target.value }))
                  }
                />
              </label>
            )}
          </fieldset>
        ))}
      </div>
    </Dialog>
  );
}

// One side of a content conflict. The document object stays the same while
// the preview does, so typing a manual resolution or picking a side does not
// recreate the reader (its editor is rebuilt whenever `content` changes).
function ConflictSide({ json, label }: { json: PageNode[]; label: string }) {
  const content = useMemo(() => ({ type: "doc", content: json }), [json]);
  return <PageReader content={content} label={label} />;
}
