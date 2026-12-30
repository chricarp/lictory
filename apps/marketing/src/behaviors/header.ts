export function enhanceHeader({ body }: Document) {
  const main = body.querySelector("main")!;
  const footer = body.querySelector(".site-footer")!;
  const trials = [...main.querySelectorAll('.btn[data-cta="get_started"]')];
  const visible = new Set<Element>();
  let frame = 0;

  // Enable motion one frame after both observers have reported.
  const update: IntersectionObserverCallback = (entries, observer) => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    const atFooter = scrollY > 0 && visible.has(footer);
    const tryVisible = trials.some((button) => visible.has(button));
    body.toggleAttribute("data-try-visible", tryVisible);
    body.toggleAttribute("data-at-footer", atFooter);
    if (pending.delete(observer) && !pending.size)
      frame = requestAnimationFrame(() => {
        body.dataset.headerReady = "";
      });
  };

  const buttons = new IntersectionObserver(update, {
    rootMargin: "-60px 0px 0px",
  });
  // On tall screens main leaves full view as soon as scrolling starts.
  const end = new IntersectionObserver(update, {
    rootMargin: "0px 0px -8%",
    threshold: [0, 1],
  });
  const pending = new Set([end]);
  if (trials.length) pending.add(buttons);
  for (const trial of trials) buttons.observe(trial);
  end.observe(footer);
  end.observe(main);

  return () => {
    cancelAnimationFrame(frame);
    buttons.disconnect();
    end.disconnect();
    delete body.dataset.headerReady;
    delete body.dataset.tryVisible;
    delete body.dataset.atFooter;
  };
}
