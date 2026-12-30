import { useMemo, useState } from "react";
import { ClipboardCheck, FileText } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Markdown } from "@lictory/platform/components/items/markdown";
import { useItem } from "@lictory/platform/components/items/item-context";
import { acceptanceCriteria } from "@lictory/platform/components/items/acceptance-criteria";
import { tr } from "@lictory/core/i18n/text";

// What was asked, beside the change that answers it: the acceptance
// criteria when the text has them, else the text itself.
export function WhatWasAsked() {
  const { current } = useItem();
  const content = current?.content.trim() ?? "";
  const criteria = useMemo(() => acceptanceCriteria(content), [content]);
  const [whole, setWhole] = useState(false);
  const text = criteria ?? content;
  if (!text) return null;
  const long = text.length > 700 || text.split("\n").length > 12;
  return (
    <section
      aria-label={criteria ? tr("Acceptance criteria") : tr("What was asked")}
      data-what-was-asked
      className="rounded-xl bg-card shadow-(--shadow-border)"
    >
      <h2 className="flex h-10 items-center gap-2 border-b px-3.5 text-[13px] font-semibold [&_svg]:size-4 [&_svg]:text-muted-foreground">
        {criteria ? <ClipboardCheck aria-hidden /> : <FileText aria-hidden />}
        {criteria ? tr("Acceptance criteria") : tr("What was asked")}
      </h2>
      <div
        className={cn(
          "px-3.5 py-3",
          long && !whole && "max-h-60 scroll-fade-b overflow-hidden",
        )}
      >
        <Markdown source={text} className="text-[13px] leading-5" />
      </div>
      {long && (
        <div className="border-t px-2 py-1.5">
          <Button size="sm" variant="ghost" onClick={() => setWhole(!whole)}>
            {whole ? tr("Show less") : tr("Show all")}
          </Button>
        </div>
      )}
    </section>
  );
}
