import {
  downloadPath,
  shiftDownloadPath,
} from "@lictory/marketing/lib/get-started";

// The header's live state, on the server-rendered markup
// (components/marketing/header.tsx): a hairline once the page scrolls, the
// section being read marked in both navigations, and the desktop indicator
// under it.

/** The navigation entry for a page's own path, before any section is read. */
export function pageNavHref(pathname: string) {
  if (pathname === "/guides" || pathname.startsWith("/guides/"))
    return "/guides";
  return pathname === downloadPath || pathname === shiftDownloadPath
    ? pathname
    : null;
}

export function enhanceHeader(header: HTMLElement, pathname: string) {
  const nav = header.querySelector<HTMLElement>(".desktop-nav");
  const indicator = nav?.querySelector<HTMLElement>(".nav-indicator");
  const links = [
    ...header.querySelectorAll<HTMLAnchorElement>(
      ".desktop-nav a[href], .mobile-nav-panel a[href]",
    ),
  ];
  const hrefs = [...new Set(links.map((link) => link.getAttribute("href")!))];
  const targets = hrefs.flatMap((href) => {
    if (!href.startsWith("#")) return [];
    const element = document.getElementById(href.slice(1));
    return element ? [{ href, element }] : [];
  });

  const place = () => {
    if (!nav || !indicator) return;
    const active = nav.querySelector<HTMLAnchorElement>("[aria-current]");
    const position = active
      ? active.offsetLeft + active.offsetWidth / 2 - 8
      : null;
    indicator.style.opacity = position === null ? "0" : "1";
    indicator.style.transform = `translateX(${position ?? 0}px)`;
  };

  let frame = 0;
  let previousScrolled: boolean | undefined;
  let previousHref: string | null | undefined;
  const update = () => {
    frame = 0;
    const scrolled = window.scrollY > 32;
    let href = pageNavHref(pathname);
    // Read only the navigation targets, once per frame.
    for (const target of targets) {
      if (target.element.getBoundingClientRect().top <= 160) href = target.href;
    }
    if (previousScrolled !== scrolled) {
      previousScrolled = scrolled;
      header.toggleAttribute("data-scrolled", scrolled);
    }
    if (previousHref !== href) {
      previousHref = href;
      for (const link of links) {
        if (link.getAttribute("href") === href)
          link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
      place();
    }
  };
  const schedule = () => {
    if (!frame) frame = window.requestAnimationFrame(update);
  };
  update();
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  const observer = nav ? new ResizeObserver(place) : null;
  if (nav) observer?.observe(nav);
  return () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    observer?.disconnect();
  };
}
