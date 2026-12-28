import { CtaLink } from "@lictory/marketing/components/marketing/cta-link";
import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import type {
  CtaPageType,
  CtaTracking,
} from "@lictory/marketing/lib/cta-analytics";
import {
  getStartedLabel,
  installLabel,
  installUrl,
  repositoryLabel,
  repositoryUrl,
  tryUrl,
} from "@lictory/marketing/lib/get-started";

// The website's calls to action: try Lictory on your computer (primary),
// install it on a server (second) or read its code.

export function HeaderGetStartedLink({ page }: { page: CtaPageType }) {
  return (
    <CtaLink
      href={tryUrl}
      tracking={{ cta: "get_started", placement: "header", page }}
    >
      {getStartedLabel}
    </CtaLink>
  );
}

/** The primary call to action: the laptop trial. */
export function GetStartedCta({
  placement,
  page,
  label = getStartedLabel,
  className,
}: {
  placement: CtaTracking["placement"];
  page: CtaPageType;
  label?: string;
  className?: string;
}) {
  return (
    <CtaLink
      href={tryUrl}
      tracking={{ cta: "get_started", placement, page }}
      size="lg"
      className={className}
    >
      {label}
    </CtaLink>
  );
}

/** The secondary call to action: the source repository. */
export function RepositoryCta({
  placement,
  page,
  label = repositoryLabel,
  className,
}: {
  placement: CtaTracking["placement"];
  page: CtaPageType;
  label?: string;
  className?: string;
}) {
  return (
    <CtaLink
      href={repositoryUrl}
      tracking={{ cta: "github", placement, page }}
      size="lg"
      variant="secondary"
      className={className}
    >
      {label}
    </CtaLink>
  );
}

/**
 * Under the trial button: what the trial needs, then the step after it, the
 * server installation guide.
 */
export function InstallServerLink({
  placement,
  page,
}: {
  placement: CtaTracking["placement"];
  page: CtaPageType;
}) {
  return (
    <p>
      One command on your computer. Needs Docker and access to a language model.
      <br />
      Ready for your team?{" "}
      <TrackedLink
        href={installUrl}
        tracking={{ cta: "install_server", placement, page }}
      >
        {installLabel}
      </TrackedLink>
    </p>
  );
}

/** The legal pages' header link to the laptop trial. */
export function GetStartedTextLink({ className }: { className?: string }) {
  return (
    <TrackedLink
      href={tryUrl}
      tracking={{ cta: "get_started", placement: "header", page: "legal" }}
      className={className}
    >
      {getStartedLabel}
    </TrackedLink>
  );
}
