// The phone navigation's menu on the server-rendered markup
// (components/marketing/mobile-nav.tsx): opens from its button, closes on
// Escape (back to the button), on a press or focus outside, on a link, and
// when the window grows to the desktop layout. Keyboard use shows focus
// rings and skips the motion (data-keyboard).
export function enhanceMobileNav(root: HTMLElement) {
  const trigger = root.querySelector<HTMLButtonElement>(":scope > button");
  const panel = root.querySelector<HTMLElement>(".mobile-nav-panel");
  if (!trigger || !panel) return () => undefined;
  let open = false;

  const dismiss = (event: PointerEvent) => {
    if (event.target instanceof Node && !root.contains(event.target))
      setOpen(false);
  };
  function setOpen(next: boolean) {
    if (next === open) return;
    open = next;
    root.toggleAttribute("data-open", open);
    trigger!.setAttribute(
      "aria-label",
      open ? "Close navigation" : "Open navigation",
    );
    trigger!.setAttribute("aria-expanded", String(open));
    panel!.setAttribute("aria-hidden", String(!open));
    panel!.inert = !open;
    if (open) document.addEventListener("pointerdown", dismiss);
    else document.removeEventListener("pointerdown", dismiss);
  }
  const setKeyboard = (keyboard: boolean) =>
    root.toggleAttribute("data-keyboard", keyboard);

  const onKeyDown = (event: KeyboardEvent) => {
    setKeyboard(true);
    if (event.key === "Escape" && open) {
      setOpen(false);
      trigger.focus();
    }
  };
  const onFocusOut = (event: FocusEvent) => {
    if (!root.contains(event.relatedTarget as Node | null)) setOpen(false);
  };
  const onTrigger = (event: MouseEvent) => {
    setKeyboard(event.detail === 0);
    setOpen(!open);
  };
  const onLink = (event: MouseEvent) => {
    if (!(event.target as Element).closest("a")) return;
    setKeyboard(event.detail === 0);
    setOpen(false);
  };
  // Observe the breakpoint from the start, including a quick trip to desktop
  // and back. Read the event's value rather than the later viewport size.
  const desktop = window.matchMedia("(min-width: 960px)");
  const resize = (event: MediaQueryListEvent) => {
    if (event.matches) setOpen(false);
  };

  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("focusout", onFocusOut);
  trigger.addEventListener("click", onTrigger);
  panel.addEventListener("click", onLink);
  desktop.addEventListener("change", resize);
  return () => {
    root.removeEventListener("keydown", onKeyDown);
    root.removeEventListener("focusout", onFocusOut);
    trigger.removeEventListener("click", onTrigger);
    panel.removeEventListener("click", onLink);
    desktop.removeEventListener("change", resize);
    document.removeEventListener("pointerdown", dismiss);
  };
}
