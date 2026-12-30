export function enhanceHeader(root: Document) {
  // Let the browser resolve view timelines at the initial scroll position
  // before enabling transitions, or the button fades in from the wrong color.
  const body = root.body;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() =>
      body.setAttribute("data-header-ready", ""),
    );
  });
  const cleanup = () => {
    cancelAnimationFrame(frame);
    body.removeAttribute("data-header-ready");
  };
  if (CSS.supports("timeline-scope: --footer")) return cleanup;

  // Older browsers only need to observe the buttons and footer. CSS always
  // handles the split at a field's edge.
  const visible = new Set<Element>();
  const buttons = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      body.toggleAttribute("data-try-visible", visible.size > 0);
    },
    { rootMargin: "-60px 0px 0px" },
  );
  for (const button of root.querySelectorAll(
    'main .btn[data-cta="get_started"]',
  ))
    buttons.observe(button);

  const footer = root.querySelector(".site-footer");
  const end = new IntersectionObserver(
    ([entry]) => {
      body.toggleAttribute("data-at-footer", entry!.isIntersecting);
    },
    { rootMargin: "0px 0px -8%" },
  );
  if (footer) end.observe(footer);
  return () => {
    cleanup();
    buttons.disconnect();
    end.disconnect();
    body.removeAttribute("data-try-visible");
    body.removeAttribute("data-at-footer");
  };
}
