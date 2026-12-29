import { cn } from "@lictory/core/lib/utils";

/** An imported image file, as Next.js gives it. */
type Art = { src: string; width: number; height: number };

/**
 * A picture made of dots: a hand, a server, a book. The art is cobalt or
 * white dots on nothing, so it sits on the page's own ground. A phone gets
 * its own drawing (`phone`), with dots the right size for that width, not a
 * smaller copy. Without `alt` it is decoration.
 *
 * Import the files where they are used:
 * `import grip from "@lictory/ui/dots/grip.webp"`.
 */
export function Dots({
  art,
  phone,
  alt = "",
  first = false,
  className,
}: {
  art: Art;
  phone?: Art;
  alt?: string;
  /** In the first screen: load it at once. */
  first?: boolean;
  className?: string;
}) {
  return (
    <picture className={cn("dots", className)}>
      {phone ? (
        <source
          media="(max-width: 899px)"
          srcSet={phone.src}
          width={phone.width}
          height={phone.height}
        />
      ) : null}
      <img
        src={art.src}
        width={art.width}
        height={art.height}
        alt={alt}
        loading={first ? "eager" : "lazy"}
        fetchPriority={first ? "high" : undefined}
        decoding="async"
      />
    </picture>
  );
}
