import type { ReactNode } from "react";
import { Bot, FileText } from "lucide-react";
import {
  partIds,
  partNames,
  type OrganizationParts,
  type Part,
} from "@lictory/core/contracts/parts";
import { Checkbox } from "@lictory/ui/checkbox";
import { tr, msg, type Message } from "@lictory/core/i18n/text";

// What each part of Lictory is for, in one sentence, wherever a person
// chooses (setup, Organization settings → General).
export const partDetails: Record<Part, { icon: ReactNode; sentence: Message }> =
  {
    work: {
      icon: <FileText />,
      sentence: msg(
        "Agree on proposals, review specifications and share pages and messages.",
      ),
    },
    factory: {
      icon: <Bot />,
      sentence: msg(
        "Give agents tasks on your machines and review their changes.",
      ),
    },
  };

// Setup's first question: two cards, both chosen, at least one stays.
export function PartChoice({
  value,
  onChange,
  labelledBy,
}: {
  value: OrganizationParts;
  onChange: (value: OrganizationParts) => void;
  labelledBy: string;
}) {
  const only = partIds.filter((part) => value[part]).length === 1;
  return (
    <div role="group" aria-labelledby={labelledBy} className="space-y-3">
      {partIds.map((part) => (
        <label
          key={part}
          data-part={part}
          className="flex cursor-default items-start gap-4 rounded-2xl bg-card p-4 shadow-(--shadow-border) transition-shadow duration-150 hover:bg-muted/40 has-data-checked:bg-card has-data-checked:ring-2 has-data-checked:ring-primary"
        >
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground [&_svg]:size-4"
          >
            {partDetails[part].icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">
              {tr(partNames[part])}
            </span>
            <span
              id={`part-${part}-sentence`}
              className="mt-0.5 block text-[13px] leading-5 text-pretty text-muted-foreground"
            >
              {tr(partDetails[part].sentence)}
            </span>
          </span>
          <Checkbox
            className="mt-1 size-4"
            aria-label={tr(partNames[part])}
            aria-describedby={`part-${part}-sentence`}
            checked={value[part]}
            // The last one stays: an organization uses something.
            readOnly={only && value[part]}
            onCheckedChange={(checked) =>
              onChange({ ...value, [part]: checked })
            }
          />
        </label>
      ))}
    </div>
  );
}
