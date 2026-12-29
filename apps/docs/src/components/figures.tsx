import {
  ImageZoom,
  type ImageZoomProps,
} from "fumadocs-ui/components/image-zoom";
import type { StaticImageData } from "next/image";
import type { CSSProperties, ReactNode } from "react";

import { art, type ArtName } from "@lictory/docs/lib/art";
import { Dots } from "@lictory/ui/dots/dots";

// What a page shows beside its text, all in the same frame: a quiet field
// with a hairline, and the caption below. lib/mdx/rehype-figures.ts writes
// Picture and Diagram from plain Markdown.

/** Screenshots hold two pixels per point; a phone keeps a phone's size. */
function displaySize({ width, height }: StaticImageData) {
  const scale = Math.min(1 / 2, 680 / height);
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

type ScreenshotProps = { image: StaticImageData } & Omit<
  ImageZoomProps,
  "src" | "width" | "height" | "zoomInProps"
>;

function Screenshot({ image, ...props }: ScreenshotProps) {
  return (
    <ImageZoom
      {...props}
      {...displaySize(image)}
      src={image}
      zoomInProps={{}}
    />
  );
}

/** A Markdown image. It opens at full size on a click. */
export function Picture({
  src,
  dark,
  alt,
  loading,
  children,
}: {
  src: StaticImageData;
  /** The same screen in the dark theme (`<name>-dark.webp`). */
  dark?: StaticImageData;
  alt: string;
  loading?: "eager";
  children?: ReactNode;
}) {
  // A whole window needs more than the text column to be readable.
  const wide = displaySize(src).width > 680;
  return (
    <figure className="docs-figure not-prose" data-wide={wide ? "" : undefined}>
      <div
        className="docs-plate docs-picture"
        data-pair={dark ? "" : undefined}
        style={
          { "--shot-width": `${displaySize(src).width}px` } as CSSProperties
        }
      >
        <Screenshot image={src} alt={alt} loading={loading} />
        {dark && <Screenshot image={dark} alt={alt} />}
      </div>
      {children}
    </figure>
  );
}

/** A Mermaid fence, already drawn (lib/mdx/diagram.ts). */
export function Diagram({
  svg,
  width,
  narrow,
  narrowWidth,
  children,
}: {
  svg: string;
  width: number;
  /** The same diagram for a phone. */
  narrow?: string;
  narrowWidth?: number;
  children?: ReactNode;
}) {
  return (
    <figure className="docs-figure not-prose">
      <Drawn svg={svg} width={width} show={narrow ? "column" : undefined} />
      {narrow && <Drawn svg={narrow} width={narrowWidth!} show="phone" />}
      {children}
    </figure>
  );
}

function Drawn({
  svg,
  width,
  show,
}: {
  svg: string;
  width: number;
  show?: "column" | "phone";
}) {
  // Too wide for a phone, it scrolls there, also from the keyboard.
  const scrolls = width > 380 && show !== "column";
  return (
    <div
      {...(scrolls && {
        role: "group",
        tabIndex: 0,
        "aria-label": "Diagram, scrolls sideways on a narrow screen",
      })}
      className="docs-plate docs-diagram"
      data-show={show}
      style={{ "--diagram-width": width } as CSSProperties}
      // The build drew this markup from the page's own source.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/** A section's dot picture, `<Art name="spaces" />`, beside the page's title. */
export function Art({ name }: { name: ArtName }) {
  const { light, dark, alt } = art[name];
  return (
    // Shown at the size it is drawn for, two pixels to a point.
    <div
      className="docs-art not-prose"
      style={{ "--art-width": `${light.width / 2}px` } as CSSProperties}
    >
      <Dots art={light} alt={alt} />
      <Dots art={dark} alt={alt} />
    </div>
  );
}
