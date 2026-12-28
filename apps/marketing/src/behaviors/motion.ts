// The moving line of the home page (packages/ui/src/scenes/scenes.css): its
// button holds and resumes it, and it rests while it is out of view.
export function enhanceMotion(field: HTMLElement) {
  const button = field.querySelector<HTMLButtonElement>("[data-motion-toggle]");
  let held = false;
  let visible = true;
  const update = () => field.toggleAttribute("data-paused", held || !visible);
  const onClick = () => {
    held = !held;
    button?.setAttribute(
      "aria-label",
      held ? "Play the animation" : "Pause the animation",
    );
    button?.toggleAttribute("data-held", held);
    update();
  };
  button?.addEventListener("click", onClick);
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting;
    update();
  });
  observer.observe(field);
  return () => {
    button?.removeEventListener("click", onClick);
    observer.disconnect();
  };
}
