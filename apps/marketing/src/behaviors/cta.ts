import {
  trackCtaClick,
  type CtaTracking,
} from "@lictory/marketing/lib/cta-analytics";

// Calls to action are plain links that carry what they report
// (components/marketing/tracked-link.tsx); one listener reports their
// clicks, without delaying navigation.

export function ctaAttributes({ cta, placement, page }: CtaTracking) {
  return {
    "data-cta": cta,
    "data-cta-placement": placement,
    "data-cta-page": page,
  } as const;
}

/** The call to action a click landed on, with the address it leads to. */
export function clickedCta(
  target: EventTarget | null,
): { tracking: CtaTracking; href: string } | null {
  const link = (target as Element | null)?.closest?.("a[data-cta]");
  if (!link) return null;
  return {
    tracking: {
      cta: link.getAttribute("data-cta") as CtaTracking["cta"],
      placement: link.getAttribute(
        "data-cta-placement",
      ) as CtaTracking["placement"],
      page: link.getAttribute("data-cta-page") as CtaTracking["page"],
    },
    href: link.getAttribute("href") ?? "",
  };
}

export function trackCtaClicks(root: Document) {
  const onClick = (event: MouseEvent) => {
    const clicked = clickedCta(event.target);
    if (clicked) trackCtaClick(clicked.tracking, clicked.href);
  };
  root.addEventListener("click", onClick, true);
  return () => root.removeEventListener("click", onClick, true);
}
