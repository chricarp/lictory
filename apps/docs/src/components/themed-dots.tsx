import type { StaticImageData } from "next/image";

import { Dots } from "@lictory/ui/dots/dots";

/** Asks for a file at once where the media query holds. */
const preload = ({ src }: StaticImageData, media: string) =>
  `<link rel="preload" as="image" href="${src}" media="${media}" fetchpriority="high">`;

/**
 * A first-screen dot picture, drawn once for each theme. Eager images would
 * download both drawings, so they stay lazy, which skips the hidden one, and
 * the page asks at once for the one the system's theme shows.
 */
export function ThemedDots({
  light,
  dark,
  lightPhone,
  darkPhone,
  alt,
  className = "",
}: {
  light: StaticImageData;
  dark: StaticImageData;
  lightPhone?: StaticImageData;
  darkPhone?: StaticImageData;
  alt: string;
  className?: string;
}) {
  const requests = [
    { scheme: "light", art: light, phone: lightPhone },
    { scheme: "dark", art: dark, phone: darkPhone },
  ].flatMap(({ scheme, art, phone }) => {
    const system = `(prefers-color-scheme: ${scheme})`;
    return phone
      ? [
          preload(art, `${system} and (min-width: 900px)`),
          preload(phone, `${system} and (max-width: 899px)`),
        ]
      : preload(art, system);
  });
  return (
    <>
      {/* As markup: React lifts a <link> into the head, and loads it for every
          page that a link on screen only prefetches. */}
      <span hidden dangerouslySetInnerHTML={{ __html: requests.join("") }} />
      <Dots
        art={light}
        phone={lightPhone}
        alt={alt}
        className={`docs-dots-light ${className}`}
      />
      <Dots
        art={dark}
        phone={darkPhone}
        alt={alt}
        className={`docs-dots-dark ${className}`}
      />
    </>
  );
}
