// The server renders the last beat. Play once on entry, unless the visitor
// prefers reduced motion. Even the waits use the scene’s animation clock
// so pausing it off screen also stops the time between beats.

import type { Steps } from "@lictory/marketing/components/scenes/kit";

function timing(scene: HTMLElement) {
  const style = getComputedStyle(scene);
  const travel = style.getPropertyValue("--travel");
  const arrive = style.getPropertyValue("--arrive");
  const move = Number(style.getPropertyValue("--move-ms"));
  const enter = Number(style.getPropertyValue("--enter-ms"));
  const pressTime = 200;
  return { travel, arrive, move, enter, pressTime };
}
type Timing = ReturnType<typeof timing>;

function sceneClock(scene: HTMLElement, held: () => boolean) {
  const view = scene.parentElement!;
  // A wait has no painted effect. Keep it even when the browser omits
  // a paused wait from getAnimations() at a frame boundary.
  let delay: Animation | undefined;
  function animations() {
    const active = view.getAnimations({ subtree: true });
    if (delay && !active.includes(delay)) active.push(delay);
    return active;
  }
  async function wait(ms: number) {
    const clock = scene.animate(null, ms);
    delay = clock;
    if (held()) clock.pause();
    try {
      await clock.finished;
    } finally {
      if (delay === clock) delay = undefined;
    }
  }

  function hold() {
    const still = held();
    for (const animation of animations())
      if (still) animation.pause();
      else if (animation.playState === "paused") animation.play();
  }

  function cancel() {
    for (const animation of animations()) animation.cancel();
  }

  return { wait, hold, cancel };
}

function onStage(part: HTMLElement, beat: number) {
  const { from = 0, until = Infinity } = part.dataset;
  return Number(from) <= beat && beat < Number(until);
}

function sceneFrames(
  scene: HTMLElement,
  { travel, arrive, move, enter }: Timing,
  onError: (error: unknown) => void,
) {
  const view = scene.parentElement!;
  const parts = [
    ...view.querySelectorAll<HTMLElement>("[data-from], [data-until]"),
  ];
  const movers = [
    ...view.querySelectorAll<HTMLElement | SVGElement>("[data-moves]"),
  ];
  const growers = [...scene.querySelectorAll<HTMLElement>("[data-grows]")];

  const fade = 150;
  function enterPart(part: HTMLElement) {
    if (part.hasAttribute("data-crossfade")) {
      // The old label clears first: the two are not the same width.
      part.animate(
        { opacity: [0, 1] },
        { duration: fade, delay: 120, easing: travel, fill: "backwards" },
      );
      return;
    }
    if (part.hasAttribute("data-slide")) {
      part.animate(
        { transform: ["translateY(100%)", "none"] },
        { duration: move, easing: arrive },
      );
      return;
    }
    part.animate(
      { opacity: [0, 1], transform: ["translateY(6px)", "none"] },
      {
        duration: enter,
        delay: part.hasAttribute("data-payoff") ? 220 : 100,
        easing: arrive,
        fill: "backwards",
      },
    );
  }

  function leavePart(
    part: HTMLElement,
    left: number,
    top: number,
    width: number,
  ) {
    if (!width) {
      part.hidden = true;
      return;
    }
    const slide = part.hasAttribute("data-slide");
    if (!slide)
      part.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${width}px;margin:0`;
    part
      .animate(
        slide ? { transform: ["none", "translateY(100%)"] } : { opacity: 0 },
        { duration: slide ? 310 : fade, easing: travel },
      )
      .finished.then(
        () => {
          part.hidden = true;
          part.style.cssText = "";
        },
        (error) => {
          part.style.cssText = "";
          onError(error);
        },
      );
  }

  return function show(beat: number, moving = true) {
    if (!moving) {
      for (const part of parts) {
        part.hidden = !onStage(part, beat);
        part.style.cssText = "";
      }
      scene.dataset.beat = String(beat);
      return;
    }
    const before = movers.map((mover) => mover.getBoundingClientRect());
    const heights = growers.map((grower) => grower.offsetHeight);
    const leaving: HTMLElement[] = [];
    const arriving: HTMLElement[] = [];
    for (const part of parts) {
      const on = onStage(part, beat);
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
      leavePart(part, left, top, width);
    });
    for (const part of arriving) part.hidden = false;
    scene.dataset.beat = String(beat);
    arriving.forEach(enterPart);
    const grown = growers.map((grower) => grower.offsetHeight);
    growers.forEach((grower, i) => {
      if (heights[i] === grown[i]) return;
      grower.animate(
        { height: [`${heights[i]}px`, `${grown[i]}px`] },
        { duration: move, easing: travel },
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
        { duration: move, easing: travel },
      );
    });
    // What leaves does so from where it was, wherever its box went.
    leaving.forEach((part, i) => {
      const { left, top, width, shown } = boxes[i]!;
      if (!width || part.hasAttribute("data-slide")) return;
      const mover = moved.get(part.closest("[data-moves]"));
      part.style.left = `${left + shown.x - places[i]!.x - (mover?.x ?? 0)}px`;
      part.style.top = `${top + shown.y - places[i]!.y - (mover?.y ?? 0)}px`;
    });
  };
}

function scenePointer(
  scene: HTMLElement,
  { travel, arrive, pressTime }: Timing,
) {
  const cursor = scene.querySelector<SVGElement>("[data-cursor]")!;
  let at = { x: 0, y: 0 };

  const onPhone = () =>
    getComputedStyle(cursor).getPropertyValue("--finger") === "1";

  const place = ({ x, y }: typeof at) => `translate(${x}px, ${y}px)`;
  function locate(name: string) {
    const target = [
      ...scene.querySelectorAll<HTMLElement>(`[data-press="${name}"]`),
    ].find((element) => element.offsetWidth);
    if (!target) return;
    const box = target.getBoundingClientRect();
    const stage = scene.getBoundingClientRect();
    const finger = onPhone();
    cursor.toggleAttribute("data-tap", finger);
    // A mouse stops beside the words it clicks; a finger lands on them.
    const to = {
      x: box.x - stage.x + (finger ? box.width / 2 : box.width - 8),
      y: box.y - stage.y + (finger ? box.height / 2 : box.height - 7),
    };
    return { target, stage, finger, to };
  }

  async function press(name: string) {
    const start = locate(name);
    if (!start) return;
    const { stage, finger, to } = start;
    if (cursor.style.opacity !== "1") {
      at = finger
        ? to
        : {
            x: Math.min(stage.width - 26, to.x + 130),
            y: Math.min(stage.height - 32, to.y + 110),
          };
      cursor.style.opacity = "1";
      cursor.animate({ opacity: [0, 1] }, pressTime);
    }
    const way = Math.hypot(to.x - at.x, to.y - at.y);
    cursor.style.transform = place(to);
    const bend = Math.min(32, way * 0.1);
    const mid = { x: (at.x + to.x) / 2, y: (at.y + to.y) / 2 + bend };
    await cursor.animate(
      { transform: [place(at), place(mid), place(to)] },
      {
        duration: finger ? pressTime : Math.min(810, 380 + way * 0.8),
        easing: travel,
      },
    ).finished;
    // The target may have moved or switched to the phone layout during travel.
    const end = locate(name);
    if (!end) return leaveCursor();
    at = end.to;
    cursor.style.transform = place(at);
    end.target.animate(
      { scale: [1, 0.96, 1] },
      { duration: pressTime, easing: arrive },
    );
    // Individual scale would also scale the distance from the scene's corner.
    await cursor.animate(
      { transform: [place(at), `${place(at)} scale(.86)`, place(at)] },
      pressTime,
    ).finished;
  }

  function leaveCursor() {
    if (cursor.style.opacity !== "1") return;
    cursor.style.opacity = "0";
    cursor.animate({ opacity: [1, 0] }, pressTime);
  }

  function reset() {
    cursor.style.cssText = "";
    delete cursor.dataset.tap;
  }

  return { onPhone, press, leaveCursor, reset };
}

function enhanceScene(scene: HTMLElement, button: HTMLButtonElement) {
  const field = scene.querySelector<HTMLElement>("[data-type]");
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
  let disposed = false;
  const motion = timing(scene);
  const show = sceneFrames(scene, motion, onError);
  const pointer = scenePointer(scene, motion);
  const clock = sceneClock(scene, () => paused || !visible || document.hidden);

  function onError(error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    if (disposed) return;
    console.error("Could not play scene", button.dataset.sceneButton, error);
    cleanup();
  }

  function label() {
    const state = playing ? (paused ? "paused" : "playing") : rest;
    const name = button.dataset.sceneButton;
    button.dataset.state = state;
    button.setAttribute(
      "aria-label",
      state === "playing"
        ? `Pause: ${name}`
        : state === "paused"
          ? `Play: ${name}`
          : `Replay: ${name}`,
    );
  }

  function hold() {
    clock.hold();
    label();
  }

  async function play() {
    const mine = ++run;
    clock.cancel();
    playing = true;
    paused = waiting = false;
    rest = "done";
    label();
    pointer.reset();
    if (field) field.textContent = "";
    show(0, false);
    scene.dataset.running = "";
    for (let beat = 0; beat < last; beat++) {
      // Read at every beat: a window can be made narrower on the way.
      const phone = pointer.onPhone();
      const steps = JSON.parse(
        scene.dataset[phone ? "phoneSteps" : "steps"]!,
      ) as Steps;
      const [ms, target] = steps[beat]!;
      if (field && Number(field.dataset.type) === beat) {
        for (const letter of field.dataset.text!) {
          field.textContent += letter;
          await clock.wait(letter === "." ? 165 : letter === " " ? 78 : 42);
          if (mine !== run) return;
        }
      }
      await clock.wait(ms);
      if (mine !== run) return;
      if (target) await pointer.press(target);
      if (mine !== run) return;
      show(beat + 1);
      if (phone || !steps[beat + 1]?.[1]) pointer.leaveCursor();
    }
    await clock.wait(600);
    if (mine !== run) return;
    delete scene.dataset.running;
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
      } else if (waiting && enough) void play().catch(onError);
      hold();
    },
    { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
  );
  observer.observe(scene);
  const toggle = () => {
    if (playing) paused = !paused;
    else void play().catch(onError);
    hold();
  };
  button.addEventListener("click", toggle);
  document.addEventListener("visibilitychange", hold);

  function cleanup() {
    if (disposed) return;
    disposed = true;
    run++;
    observer.disconnect();
    button.removeEventListener("click", toggle);
    document.removeEventListener("visibilitychange", hold);
    clock.cancel();
    delete scene.dataset.running;
    show(last, false);
    pointer.reset();
    button.hidden = true;
    delete button.dataset.state;
  }

  return cleanup;
}

export function enhanceScenes(root: Document) {
  const cleanups: (() => void)[] = [];

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  function reset() {
    for (const cleanup of cleanups.splice(0)) cleanup();
  }
  function update() {
    reset();
    if (reduced.matches) return;
    for (const scene of root.querySelectorAll<HTMLElement>("[data-scene]")) {
      const button = scene
        .closest(".moment")
        ?.querySelector<HTMLButtonElement>("[data-scene-button]");
      if (button) cleanups.push(enhanceScene(scene, button));
    }
  }
  update();
  reduced.addEventListener("change", update);
  return () => {
    reduced.removeEventListener("change", update);
    reset();
  };
}
