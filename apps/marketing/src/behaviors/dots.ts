import type { DotsReply, DotsRequest } from "./dots-worker";

// The dot pictures (packages/ui/src/dots) react to the pointer: the dots part
// under a mouse or a finger, a click or a tap sends a wave through them, and
// they settle back. Until someone touches a picture it is only an image. Then
// a worker draws it on a canvas in the same place (dots-worker.ts), and once
// the dots are home the image is back and nothing runs. The page scrolls as
// always: no listener here can hold it.

/** CSS pixels around the pointer that move. */
const reach = 74;
/** CSS pixels a dot may leave the picture by before it is cut off. */
const margin = 24;
/** How hard the dots are pushed: by a mouse passing, or held down or a finger. */
const passing = 3.2;
const pressing = 5.5;
/** A tap: CSS pixels the finger moves at most, and milliseconds it stays. */
const slop = 10;
const pressTime = 500;

type Active = {
  id: number;
  /** The same drawing can lie behind and in front of something else. */
  layers: { image: HTMLImageElement; canvas: HTMLCanvasElement }[];
  place: ReturnType<typeof placeOf>;
  moving: boolean;
  /** Whether the worker has found the dots, and the tap that waits for it. */
  ready: boolean;
  waiting?: DotsRequest;
  /** Whether the pointer is over it. */
  touched: boolean;
};

/** Where the drawing is in its image, in the image's own CSS pixels. */
function placeOf(image: HTMLImageElement) {
  const style = getComputedStyle(image);
  const box = [
    Number.parseFloat(style.width),
    Number.parseFloat(style.height),
  ] as const;
  const { naturalWidth, naturalHeight } = image;
  let [width, height] = box;
  if (style.objectFit === "contain") {
    const fit = Math.min(width / naturalWidth, height / naturalHeight);
    width = naturalWidth * fit;
    height = naturalHeight * fit;
  }
  const [x = 50, y = 50] = style.objectPosition
    .split(" ")
    .map(Number.parseFloat);
  return {
    left: ((box[0] - width) * x) / 100,
    top: ((box[1] - height) * y) / 100,
    width,
    height,
    box,
    upright: toUpright(image),
  };
}

/** Undoes how CSS turns, mirrors or scales an element. */
function toUpright(image: HTMLImageElement) {
  let turned = new DOMMatrix();
  for (let el: Element | null = image; el; el = el.parentElement) {
    const { transform, rotate, scale } = getComputedStyle(el);
    if (transform === "none" && rotate === "none" && scale === "none") continue;
    const own = new DOMMatrix();
    if (rotate !== "none") own.rotateSelf(Number.parseFloat(rotate));
    if (scale !== "none") {
      const [x = 1, y = x] = scale.split(" ").map(Number);
      own.scaleSelf(x, y);
    }
    if (transform !== "none") own.multiplySelf(new DOMMatrix(transform));
    turned = own.multiply(turned);
  }
  turned.e = 0;
  turned.f = 0;
  return turned.inverse();
}

/** Where a point of the window is in the drawing. */
function toDrawing(
  image: HTMLImageElement,
  { left, top, width, height, box, upright }: Active["place"],
  x: number,
  y: number,
) {
  // Turning keeps the center of the box where it is.
  const shown = image.getBoundingClientRect();
  const fromCenter = upright.transformPoint({
    x: x - shown.left - shown.width / 2,
    y: y - shown.top - shown.height / 2,
  });
  return [
    ((fromCenter.x + box[0] / 2 - left) / width) * image.naturalWidth,
    ((fromCenter.y + box[1] / 2 - top) / height) * image.naturalHeight,
  ] as const;
}

/** Whether a section that cuts the picture off leaves this point to it. */
function reaches(image: HTMLImageElement, x: number, y: number) {
  for (let el = image.parentElement; el; el = el.parentElement) {
    if (getComputedStyle(el).overflowY === "visible") continue;
    const box = el.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom)
      return false;
  }
  return true;
}

export function enhanceDots(root: Document) {
  const images = [
    ...root.querySelectorAll<HTMLImageElement>("picture.dots > img"),
  ];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (
    !images.length ||
    reducedMotion.matches ||
    !("transferControlToOffscreen" in HTMLCanvasElement.prototype)
  )
    return () => undefined;

  const stop = new AbortController();
  const disable = () => {
    stop.abort();
    watch.disconnect();
    reset();
  };
  let worker: Worker | undefined;
  let ids = 0;
  const visible = new Set<HTMLImageElement>();
  const active = new Map<HTMLImageElement, Active>();
  const opened = () => new Set(active.values());

  const send = (request: DotsRequest, transfer: Transferable[] = []) =>
    worker?.postMessage(request, transfer);

  function show(picture: Active, moving: boolean) {
    picture.moving = moving;
    for (const { image, canvas } of picture.layers) {
      canvas.style.visibility = moving ? "visible" : "hidden";
      if (!moving) image.style.opacity = "";
    }
    // The image goes a frame after the canvas came: never neither of them.
    if (moving)
      requestAnimationFrame(() => {
        for (const { image } of picture.layers)
          if (picture.moving) image.style.opacity = "0";
      });
  }

  function close(picture: Active) {
    show(picture, false);
    for (const { image, canvas } of picture.layers) {
      canvas.remove();
      active.delete(image);
    }
    send({ type: "close", id: picture.id });
  }

  /** Every picture an image again, and nothing kept. */
  function reset() {
    for (const picture of opened()) close(picture);
    worker?.terminate();
    worker = undefined;
  }

  function onReply({ data }: MessageEvent<DotsReply>) {
    if (data.type === "lost") return reset();
    if (data.type === "unable") return disable();
    const picture = [...opened()].find(({ id }) => id === data.id);
    if (!picture) return;
    if (data.type === "ready") {
      picture.ready = true;
      if (picture.waiting) send(picture.waiting);
    } else show(picture, data.type === "moving");
  }

  function open(image: HTMLImageElement) {
    const { left, top } = image.getBoundingClientRect();
    const layers = images
      .filter((other) => {
        const box = other.getBoundingClientRect();
        return (
          other.currentSrc === image.currentSrc &&
          Math.abs(box.left - left) < 1 &&
          Math.abs(box.top - top) < 1
        );
      })
      .map((other) => ({ image: other, canvas: root.createElement("canvas") }));
    const picture: Active = {
      id: ids++,
      layers,
      place: placeOf(image),
      moving: false,
      ready: false,
      touched: false,
    };
    for (const layer of layers) active.set(layer.image, picture);
    handOver(picture, image).catch(disable);
    return picture;
  }

  async function handOver(picture: Active, image: HTMLImageElement) {
    const bitmap = await createImageBitmap(image, {
      premultiplyAlpha: "premultiply",
    });
    // Out of sight before the drawing was ready.
    if (active.get(image) !== picture) return bitmap.close();
    if (!worker) {
      worker = new Worker(new URL("./dots-worker.ts", import.meta.url), {
        type: "module",
      });
      worker.addEventListener("message", onReply);
      worker.addEventListener("error", disable);
    }
    const { place } = picture;
    const canvases = picture.layers.map(({ image, canvas }) => {
      const parent = image.parentElement!;
      if (getComputedStyle(parent).position === "static")
        parent.style.position = "relative";
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.cssText = `position:absolute;left:${place.left - margin}px;top:${place.top - margin}px;width:${place.width + 2 * margin}px;height:${place.height + 2 * margin}px;visibility:hidden`;
      parent.append(canvas);
      return canvas.transferControlToOffscreen();
    });
    send(
      {
        type: "open",
        id: picture.id,
        image: bitmap,
        scale: image.naturalWidth / place.width,
        margin: [
          Math.round((margin * image.naturalWidth) / place.width),
          Math.round((margin * image.naturalHeight) / place.height),
        ],
        density: window.devicePixelRatio,
        canvases,
      },
      [bitmap, ...canvases],
    );
  }

  /** The drawings under or next to a point, handed to the worker if need be. */
  function* near(x: number, y: number) {
    const found = new Set<Active>();
    for (const image of visible) {
      const box = image.getBoundingClientRect();
      if (
        x < box.left - reach ||
        x > box.right + reach ||
        y < box.top - reach ||
        y > box.bottom + reach ||
        !reaches(image, x, y)
      )
        continue;
      if (!image.complete || !image.naturalWidth) continue;
      const picture = active.get(image) ?? open(image);
      if (found.has(picture)) continue;
      found.add(picture);
      yield {
        picture,
        at: toDrawing(image, picture.place, x, y),
      };
    }
  }

  function lift(picture: Active) {
    if (picture.touched) send({ type: "lift", id: picture.id });
    picture.touched = false;
  }
  function liftAll() {
    for (const picture of opened()) lift(picture);
  }
  function move(x: number, y: number, force: number) {
    const left = opened();
    for (const { picture, at } of near(x, y)) {
      left.delete(picture);
      // Until the dots are found, the way so far would become one straight cut.
      if (!picture.ready) continue;
      picture.touched = true;
      send({ type: "stroke", id: picture.id, to: at, reach, force });
    }
    // Back at another place, the pointer starts there.
    for (const picture of left) lift(picture);
  }
  function wave(x: number, y: number, target: EventTarget | null) {
    // A button's press is its own answer.
    if (target instanceof Element && target.closest("a, button, summary"))
      return;
    for (const { picture, at } of near(x, y)) {
      const request: DotsRequest = {
        type: "wave",
        id: picture.id,
        at,
        reach: Math.min(420, picture.place.width * 0.7),
      };
      if (picture.ready) send(request);
      else picture.waiting = request;
    }
  }

  const watch = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const image = target as HTMLImageElement;
      if (isIntersecting) {
        visible.add(image);
        continue;
      }
      visible.delete(image);
      const picture = active.get(image);
      if (picture && !picture.layers.some(({ image }) => visible.has(image)))
        close(picture);
    }
  });
  for (const image of images) watch.observe(image);

  const listen = { passive: true, signal: stop.signal };
  reducedMotion.addEventListener("change", disable, listen);
  // Another width of the window has other sizes and other drawings.
  let width = window.innerWidth;
  window.addEventListener(
    "resize",
    () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      reset();
    },
    listen,
  );

  root.addEventListener(
    "pointermove",
    ({ pointerType, buttons, clientX, clientY }) => {
      if (pointerType === "mouse")
        move(clientX, clientY, buttons ? pressing : passing);
    },
    listen,
  );
  root.addEventListener(
    "pointerdown",
    ({ pointerType, button, clientX, clientY, target }) => {
      if (pointerType === "mouse" && button === 0)
        wave(clientX, clientY, target);
    },
    listen,
  );
  root.documentElement.addEventListener("pointerleave", liftAll, listen);
  // The picture moves away under a mouse that stands still.
  let scrolled = -Infinity;
  root.addEventListener(
    "scroll",
    ({ timeStamp }) => {
      scrolled = timeStamp;
      if (!finger) liftAll();
    },
    listen,
  );

  // A finger that starts up or down scrolls the page and leaves the pictures
  // alone; one that starts sideways draws; one that does not move is a tap.
  // Touch events, for a pen too, because iPhones send no click where there is no button.
  let finger:
    { x: number; y: number; since: number; draws?: boolean } | undefined;
  root.addEventListener(
    "touchstart",
    ({ touches, timeStamp }) => {
      const [first, second] = touches;
      liftAll();
      finger =
        first && !second
          ? { x: first.clientX, y: first.clientY, since: timeStamp }
          : undefined;
    },
    listen,
  );
  root.addEventListener(
    "touchmove",
    ({ touches: [touch] }) => {
      if (!finger || !touch) return;
      const { clientX, clientY } = touch;
      const dx = Math.abs(clientX - finger.x);
      const dy = Math.abs(clientY - finger.y);
      if (finger.draws === undefined && Math.max(dx, dy) > slop) {
        finger.draws = dx > dy;
        if (finger.draws) move(finger.x, finger.y, pressing);
      }
      if (finger.draws) move(clientX, clientY, pressing);
    },
    listen,
  );
  root.addEventListener(
    "touchend",
    ({ target, timeStamp }) => {
      if (
        finger &&
        finger.draws === undefined &&
        timeStamp - finger.since < pressTime &&
        // Not the finger that stops a page in motion.
        finger.since - scrolled > 100
      )
        wave(finger.x, finger.y, target);
      finger = undefined;
      liftAll();
    },
    listen,
  );
  root.addEventListener(
    "touchcancel",
    () => {
      finger = undefined;
      liftAll();
    },
    listen,
  );

  return disable;
}
