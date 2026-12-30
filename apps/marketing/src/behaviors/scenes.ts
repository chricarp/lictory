// The product scenes (components/scenes) play their steps once when they come
// into view. The server renders the last beat, so without this script, with
// reduced motion, or once a scene has played, the finished picture is what is
// there. Every wait and move is an animation of the scene, so pausing them
// pauses the scene; nothing runs while it is out of sight.

const travel = "cubic-bezier(0.45, 0, 0.1, 1)";
const arrive = "cubic-bezier(0.25, 0.8, 0.25, 1)";
type Steps = [wait: number, press?: string][];

function enhanceScene(scene: HTMLElement, button: HTMLButtonElement) {
  // The label on the view changes with the scene, but hangs outside it.
  const view = scene.parentElement!;
  const cursor = scene.querySelector<SVGElement>("[data-cursor]")!;
  const parts = [
    ...view.querySelectorAll<HTMLElement>("[data-from], [data-until]"),
  ];
  const movers = [
    ...scene.querySelectorAll<HTMLElement | SVGElement>("[data-moves]"),
  ];
  const growers = [...scene.querySelectorAll<HTMLElement>("[data-grows]")];
  const last = Number(scene.dataset.beat);
  /** The run that is playing; a new one ends the one before. */
  let run = 0;
  let playing = false;
  /** What the button offers between runs: the first one, or another. */
  let rest: "paused" | "done" = "done";
  /** Whether it is rewound, for when it comes into view. */
  let waiting = false;
  let paused = false;
  let visible = false;
  let at = { x: 0, y: 0 };

  const animations = () => view.getAnimations({ subtree: true });
  const onPhone = () =>
    getComputedStyle(cursor).getPropertyValue("--finger") === "1";
  const wait = (ms: number) => scene.animate(null, ms).finished;

  function label() {
    const state = playing ? (paused ? "paused" : "playing") : rest;
    const name = button.dataset.sceneButton;
    button.dataset.state = state;
    button.setAttribute(
      "aria-label",
      state === "playing"
        ? `Pause ${name}`
        : state === "paused"
          ? `Play ${name}`
          : `Play ${name} again`,
    );
  }

  function hold() {
    const still = paused || !visible || document.hidden;
    for (const animation of animations())
      if (still) animation.pause();
      else if (animation.playState === "paused") animation.play();
    label();
  }

  /** Shows a beat. Moving there, what stays makes room for what comes. */
  function show(beat: number, moving = true) {
    const before = moving
      ? movers.map((mover) => mover.getBoundingClientRect())
      : [];
    const heights = moving ? growers.map((grower) => grower.offsetHeight) : [];
    const leaving: HTMLElement[] = [];
    const arriving: HTMLElement[] = [];
    for (const part of parts) {
      const { from = 0, until = Infinity } = part.dataset;
      const on = Number(from) <= beat && beat < Number(until);
      if (on !== part.hidden) continue;
      (on ? arriving : leaving).push(part);
    }
    // Measured together, before any of them leaves the flow.
    const boxes = leaving.map((part) => ({
      left: part.offsetLeft,
      top: part.offsetTop,
      width: part.offsetWidth && part.offsetWidth + 1,
      shown: part.getBoundingClientRect(),
    }));
    leaving.forEach((part, i) => {
      const { left, top, width } = boxes[i]!;
      if (!moving || !width) {
        part.hidden = true;
        return;
      }
      part.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${width}px;margin:0`;
      part
        .animate({ opacity: 0 }, { duration: 160, easing: "ease-out" })
        .finished.then(
          () => {
            part.hidden = true;
            part.style.cssText = "";
          },
          () => (part.style.cssText = ""),
        );
    });
    for (const part of arriving) part.hidden = false;
    scene.dataset.beat = String(beat);
    if (!moving) return;
    for (const part of arriving)
      part.animate(
        { opacity: [0, 1], transform: ["translateY(6px)", "none"] },
        { duration: 340, delay: 90, easing: arrive, fill: "backwards" },
      );
    const grown = growers.map((grower) => grower.offsetHeight);
    growers.forEach((grower, i) => {
      if (heights[i] === grown[i]) return;
      grower.animate(
        { height: [`${heights[i]}px`, `${grown[i]}px`] },
        { duration: 460, easing: travel },
      );
    });
    const moved = new Map<
      Element | null | undefined,
      { x: number; y: number }
    >();
    const after = movers.map((mover) => mover.getBoundingClientRect());
    const places = leaving.map((part) => part.getBoundingClientRect());
    movers.forEach((mover, i) => {
      const x = before[i]!.x - after[i]!.x;
      const y = before[i]!.y - after[i]!.y;
      moved.set(mover, { x, y });
      const parent = moved.get(mover.parentElement?.closest("[data-moves]"));
      const dx = x - (parent?.x ?? 0);
      const dy = y - (parent?.y ?? 0);
      if (!after[i]!.width || Math.abs(dx) + Math.abs(dy) < 0.5) return;
      mover.animate(
        { transform: [`translate(${dx}px, ${dy}px)`, "none"] },
        { duration: 460, easing: travel },
      );
    });
    // What leaves does so from where it was, wherever its box went.
    leaving.forEach((part, i) => {
      const { left, top, width, shown } = boxes[i]!;
      if (!width) return;
      const mover = moved.get(part.closest("[data-moves]"));
      part.style.left = `${left + shown.x - places[i]!.x - (mover?.x ?? 0)}px`;
      part.style.top = `${top + shown.y - places[i]!.y - (mover?.y ?? 0)}px`;
    });
  }

  async function press(name: string) {
    const target = [
      ...scene.querySelectorAll<HTMLElement>(`[data-press="${name}"]`),
    ].find((element) => element.offsetWidth);
    if (!target) return;
    const box = target.getBoundingClientRect();
    const stage = scene.getBoundingClientRect();
    const finger =
      getComputedStyle(cursor).getPropertyValue("--finger") === "1";
    // A mouse stops beside the words it clicks; a finger lands on them.
    const to = {
      x: box.x - stage.x + (finger ? box.width / 2 : box.width - 8),
      y: box.y - stage.y + (finger ? box.height / 2 : box.height - 7),
    };
    const place = ({ x, y }: typeof to) => `translate(${x}px, ${y}px)`;
    if (cursor.style.opacity !== "1") {
      at = finger ? to : { x: to.x + 120, y: to.y + 150 };
      cursor.style.opacity = "1";
      cursor.animate({ opacity: [0, 1] }, 200);
    }
    const way = Math.hypot(to.x - at.x, to.y - at.y);
    cursor.style.transform = place(to);
    await cursor.animate(
      { transform: [place(at), place(to)] },
      {
        duration: finger ? 200 : Math.min(900, 420 + way * 0.8),
        easing: travel,
      },
    ).finished;
    at = to;
    target.animate({ scale: [1, 0.96, 1] }, { duration: 220, easing: arrive });
    await cursor.animate({ scale: [1, 0.86, 1] }, 220).finished;
  }

  function leaveCursor() {
    if (cursor.style.opacity !== "1") return;
    cursor.style.opacity = "0";
    cursor.animate({ opacity: [1, 0] }, 220);
  }

  async function play() {
    const mine = ++run;
    for (const animation of animations()) animation.cancel();
    playing = true;
    paused = waiting = false;
    rest = "done";
    label();
    cursor.style.opacity = "0";
    show(0, false);
    try {
      for (let beat = 0; beat < last; beat++) {
        // Read at every beat: a window can be made narrower on the way.
        const phone = onPhone();
        const steps = JSON.parse(
          scene.dataset[phone ? "phoneSteps" : "steps"]!,
        ) as Steps;
        const [ms, target] = steps[beat]!;
        await wait(ms);
        if (target) await press(target);
        if (mine !== run) return;
        show(beat + 1);
        if (phone || !steps[beat + 1]?.[1]) leaveCursor();
      }
      await wait(600);
    } catch {
      // Cancelled: another run began, or the page is gone.
      return;
    }
    playing = false;
    label();
  }

  const observer = new IntersectionObserver(
    ([entry]) => {
      const { boundingClientRect: box, intersectionRect, rootBounds } = entry!;
      visible = entry!.isIntersecting;
      // Enough of it, or of what fits in a low window.
      const enough =
        intersectionRect.height >=
        0.55 * Math.min(box.height, rootBounds?.height ?? box.height);
      if (button.hidden) {
        // What is already in view stays as it is. The rest waits for its turn.
        button.hidden = false;
        if (!enough) {
          waiting = true;
          rest = "paused";
          show(0, false);
        }
      } else if (waiting && enough) void play();
      hold();
    },
    { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
  );
  observer.observe(scene);
  const toggle = () => {
    if (playing) paused = !paused;
    else void play();
    hold();
  };
  button.addEventListener("click", toggle);
  document.addEventListener("visibilitychange", hold);

  return () => {
    run++;
    observer.disconnect();
    button.removeEventListener("click", toggle);
    document.removeEventListener("visibilitychange", hold);
    for (const animation of animations()) animation.cancel();
    show(last, false);
    cursor.style.cssText = "";
    button.hidden = true;
    delete button.dataset.state;
  };
}

export function enhanceScenes(root: Document) {
  const cleanups: (() => void)[] = [];
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    for (const scene of root.querySelectorAll<HTMLElement>("[data-scene]")) {
      const button = scene
        .closest(".moment")
        ?.querySelector<HTMLButtonElement>("[data-scene-button]");
      if (button) cleanups.push(enhanceScene(scene, button));
    }
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
