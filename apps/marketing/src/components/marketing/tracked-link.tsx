import Link from "next/link";
import type { ComponentProps } from "react";

import { ctaAttributes } from "@lictory/marketing/behaviors/cta";
import type { CtaTracking } from "@lictory/marketing/lib/cta-analytics";

/**
 * A link that reports `cta_clicked` without delaying navigation: it carries
 * what it reports, and behaviors/cta.ts reports its clicks.
 */
export function TrackedLink({
  tracking,
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, "href" | "onClick"> & {
  href: string;
  tracking: CtaTracking;
}) {
  return <Link {...props} href={href} {...ctaAttributes(tracking)} />;
}
