import { FileText } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { Link } from "@lictory/platform/lib/navigation";
import { knowledgeAnchor } from "@lictory/platform/components/knowledge/anchor";
import { tr } from "@lictory/core/i18n/text";

// "2 pages": the readable pages its Knowledge section lists (a 24px target),
// linking to the item's Knowledge section. Absent at zero (and never
// counting pages the reader cannot read).
export function PageCount({
  count,
  itemHref,
  className,
  long = false,
}: {
  count: number | undefined;
  itemHref: string;
  className?: string;
  // "2 pages about this item" instead of the number alone.
  long?: boolean;
}) {
  if (!count) return null;
  const label = tr(
    {
      one: "{count} page about this item",
      other: "{count} pages about this item",
    },
    { count },
  );
  return (
    <Link
      href={`${itemHref.split("#")[0]}#${knowledgeAnchor}`}
      title={label}
      aria-label={long ? undefined : label}
      className={cn(
        "relative z-10 inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] text-muted-foreground tabular-nums hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <FileText className="size-3" aria-hidden />
      {long ? label : count}
    </Link>
  );
}
