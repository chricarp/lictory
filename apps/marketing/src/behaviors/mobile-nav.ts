export function enhanceMobileNav(root: Document) {
  const trigger = root.querySelector<HTMLButtonElement>("button.menu-toggle");
  const menu = root.querySelector<HTMLDialogElement>("#mobile-menu");
  if (!trigger || !menu) return () => undefined;

  const stop = new AbortController();
  const options = { signal: stop.signal };
  const desktop = matchMedia("(min-width: 821px)");
  const open = (event: MouseEvent) => {
    const focus = { preventScroll: true, focusVisible: event.detail === 0 };
    trigger.focus(focus);
    menu.showModal();
    menu.scrollTop = 0;
    menu.querySelector("button")?.focus(focus);
  };
  const dismiss = (event: MouseEvent) => {
    if (!(event.target instanceof Element && event.target.closest("a, button")))
      return;
    menu.close();
    // WebKit restores focus with a keyboard ring even after a tap.
    if (event.detail && trigger.matches(":focus-visible")) {
      trigger.blur();
      const focus = { preventScroll: true, focusVisible: false };
      trigger.focus(focus);
    }
  };
  trigger.addEventListener("click", open, options);
  menu.addEventListener("click", dismiss, options);
  desktop.addEventListener("change", () => menu.close(), options);
  trigger.hidden = false;
  return () => {
    trigger.hidden = true;
    stop.abort();
    menu.close();
  };
}
