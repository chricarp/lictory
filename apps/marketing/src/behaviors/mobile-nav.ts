export function enhanceMobileNav(root: Document) {
  const trigger = root.querySelector<HTMLButtonElement>("button.menu-toggle");
  const menu = root.querySelector<HTMLDialogElement>("#mobile-menu");
  if (!trigger || !menu) return () => undefined;

  const desktop = window.matchMedia("(min-width: 821px)");
  const stop = new AbortController();
  const options = { signal: stop.signal };
  trigger.addEventListener(
    "click",
    () => {
      // Safari doesn't focus a button when tapped. Give the dialog a return target.
      trigger.focus({ preventScroll: true });
      menu.showModal();
      menu.scrollTop = 0;
      menu.querySelector("button")?.focus({ preventScroll: true });
    },
    options,
  );
  menu.addEventListener(
    "click",
    (event) => {
      if (event.target instanceof Element && event.target.closest("a, button"))
        menu.close();
    },
    options,
  );
  desktop.addEventListener(
    "change",
    (event) => {
      if (event.matches) menu.close();
    },
    options,
  );
  return () => {
    stop.abort();
    menu.close();
  };
}
