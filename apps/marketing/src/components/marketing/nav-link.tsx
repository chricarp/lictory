import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";
import { repositoryUrl } from "@lictory/marketing/lib/get-started";

export type NavLink = {
  label: string;
  href: string;
  /** The kind of page that marks this link as the current one. */
  page?: CtaPageType;
};

/** A link of the site navigation, marked when its page is the one open. */
export function SiteNavLink({
  link,
  page,
  className,
}: {
  link: NavLink;
  page: CtaPageType;
  className?: string;
}) {
  const current = link.page === page ? "true" : undefined;
  if (link.href === repositoryUrl)
    return (
      <TrackedLink
        className={className}
        href={link.href}
        tracking={{ cta: "github", placement: "header", page }}
      >
        {link.label}
        <ArrowUpRight aria-hidden />
      </TrackedLink>
    );
  return (
    <Link className={className} href={link.href} aria-current={current}>
      {link.label}
    </Link>
  );
}
