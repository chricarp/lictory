"use client";

import { Maximize2, X } from "lucide-react";
import Image from "next/image";
import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type Point = { x: number; y: number };

/**
 * A button over a picture that opens it larger. Where the window is smaller
 * than the enlarged picture it scrolls both ways, and starts at the point
 * that was tapped.
 */
export function Enlarge({
  src,
  width,
  height,
  shown,
  alt,
}: {
  src: string;
  width: number;
  height: number;
  /** Its width in the page, at most. */
  shown: number;
  alt: string;
}) {
  const [start, setStart] = useState<Point>();
  const button = useRef<HTMLButtonElement>(null);

  const open = (event: MouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // From the keyboard there is no point: start at the top left.
    setStart(
      event.detail === 0
        ? { x: 0, y: 0 }
        : {
            x: (event.clientX - box.left) / box.width,
            y: (event.clientY - box.top) / box.height,
          },
    );
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="docs-enlarge"
        aria-label={`Enlarge: ${alt}`}
        aria-haspopup="dialog"
        onClick={open}
      >
        <Maximize2 aria-hidden="true" />
      </button>
      {start &&
        createPortal(
          <Viewer
            start={start}
            alt={alt}
            onClose={() => {
              setStart(undefined);
              button.current?.focus({ preventScroll: true });
            }}
          >
            {/* The file the page already shows, at its own size. */}
            <Image
              src={src}
              width={width}
              height={height}
              alt={alt}
              loading="eager"
              style={
                {
                  "--width": `${width}px`,
                  "--shown": `${shown}px`,
                  "--ratio": width / height,
                } as CSSProperties
              }
            />
          </Viewer>,
          document.body,
        )}
    </>
  );
}

function Viewer({
  start,
  alt,
  onClose,
  children,
}: {
  start: Point;
  alt: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const view = dialog.current!;
    if (!view.open) view.showModal();
    view.scrollTo({
      left: start.x * view.scrollWidth - view.clientWidth / 2,
      top: start.y * view.scrollHeight - view.clientHeight / 2,
    });
  }, [start]);

  // The dialog itself scrolls, so the arrow keys move the picture while its
  // only control has the focus.
  return (
    <dialog
      ref={dialog}
      className="docs-viewer"
      aria-label={alt}
      onClose={onClose}
    >
      {children}
      <button
        type="button"
        aria-label="Close picture"
        onClick={() => dialog.current?.close()}
      >
        <span aria-hidden="true">
          <X />
        </span>
      </button>
    </dialog>
  );
}
