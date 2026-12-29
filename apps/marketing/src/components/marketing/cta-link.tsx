import type { ReactNode } from "react";

import { cn } from "@lictory/core/lib/utils";
import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import type { CtaTracking } from "@lictory/marketing/lib/cta-analytics";

/** A link that looks like a button (.btn in app/styles.css). */
export function CtaLink({
  href,
  tracking,
  children,
  variant = "primary",
  size = "md",
  className,
}: {
  href: string;
  tracking: CtaTracking;
  children: ReactNode;
  variant?: "primary" | "secondary" | "dark";
  size?: "md" | "lg";
  className?: string;
}) {
  return (
    <TrackedLink
      href={href}
      tracking={tracking}
      data-look={variant}
      data-size={size}
      className={cn("btn", className)}
    >
      {children}
    </TrackedLink>
  );
}
