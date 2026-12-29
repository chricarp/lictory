"use client";

import { Maximize2, X } from "lucide-react";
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
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              width={width}
              height={height}
              alt={alt}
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
  const pane = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const view = pane.current!;
    if (!dialog.current!.open) dialog.current!.showModal();
    view.scrollTo({
      left: start.x * view.scrollWidth - view.clientWidth / 2,
      top: start.y * view.scrollHeight - view.clientHeight / 2,
    });
    // The arrow keys move the picture at once.
    view.focus({ preventScroll: true });
  }, [start]);

  return (
    <dialog
      ref={dialog}
      className="docs-viewer"
      aria-label={alt}
      onClose={onClose}
    >
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- closing with a tap beside the picture is a pointer convenience; Escape and the close button do it for the keyboard. */}
      <div
        ref={pane}
        role="group"
        aria-label="Enlarged picture"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region needs a tab stop to scroll with arrow keys
        tabIndex={0}
        onClick={(event) => {
          const view = event.currentTarget;
          const scrolls =
            view.scrollWidth > view.clientWidth ||
            view.scrollHeight > view.clientHeight;
          // A tap on a picture that is being moved is not a wish to leave.
          if (event.target === view || !scrolls) dialog.current?.close();
        }}
      >
        {children}
      </div>
      <button
        type="button"
        aria-label="Close picture"
        onClick={() => dialog.current?.close()}
      >
        <X aria-hidden="true" />
      </button>
    </dialog>
  );
}
