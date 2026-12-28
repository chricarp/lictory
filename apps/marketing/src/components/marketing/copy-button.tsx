import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@lictory/core/lib/utils";

/**
 * Copies the text of the element with the id `source`. Plain markup:
 * behaviors/copy.ts does the copying, with or without the React runtime.
 */
export function CopyButton({
  source,
  children,
  variant = "primary",
  size = "lg",
  className,
}: {
  source: string;
  children: ReactNode;
  variant?: "primary" | "secondary";
  size?: "md" | "lg";
  className?: string;
}) {
  return (
    <button
      type="button"
      data-copy={source}
      data-variant={variant}
      data-size={size}
      className={cn("btn", className)}
    >
      <span className="copy-icon" aria-hidden>
        <Copy />
        <Check />
      </span>
      {children}
    </button>
  );
}
