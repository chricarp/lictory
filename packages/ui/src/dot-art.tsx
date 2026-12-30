import type { CSSProperties } from "react";
import { cn } from "@lictory/core/lib/utils";

// The pictures of empty and missing states, from the set the documentation
// uses (dots/): real things redrawn in dots, each saying what the place is
// for. Most have a second drawing for dark pages, where the dots are the
// light instead of the shadow.
const url = (file: URL) => `url("${file.href}")`;
const pictures = {
  // An agent's glove meeting a person's hand: agents, sessions, machines.
  agent: [
    "736 / 298",
    url(new URL("./dots/docs-agent.webp", import.meta.url)),
    url(new URL("./dots/docs-agent-dark.webp", import.meta.url)),
  ],
  // The glove with a page of finished work: what agents can take or did.
  work: [
    "664 / 544",
    url(new URL("./dots/docs-factory.webp", import.meta.url)),
    url(new URL("./dots/docs-factory-dark.webp", import.meta.url)),
  ],
  channels: [
    "572 / 554",
    url(new URL("./dots/docs-channels.webp", import.meta.url)),
    url(new URL("./dots/docs-channels-dark.webp", import.meta.url)),
  ],
  code: [
    "716 / 358",
    url(new URL("./dots/docs-code.webp", import.meta.url)),
    url(new URL("./dots/docs-code-dark.webp", import.meta.url)),
  ],
  // A bell: what asks for someone.
  inbox: [
    "400 / 552",
    url(new URL("./dots/docs-inbox.webp", import.meta.url)),
    url(new URL("./dots/docs-inbox-dark.webp", import.meta.url)),
  ],
  // An open book: spaces, pages, what the organization knows.
  knowledge: [
    "736 / 348",
    url(new URL("./dots/docs-spaces.webp", import.meta.url)),
    url(new URL("./dots/docs-spaces-dark.webp", import.meta.url)),
  ],
  // A hand holding a specification: proposals and drafts.
  proposal: [
    "412 / 532",
    url(new URL("./dots/docs-specifications.webp", import.meta.url)),
    url(new URL("./dots/docs-specifications-dark.webp", import.meta.url)),
  ],
  // A compass: planning, boards, backlogs, iterations.
  planning: [
    "636 / 532",
    url(new URL("./dots/docs-start.webp", import.meta.url)),
    url(new URL("./dots/docs-start-dark.webp", import.meta.url)),
  ],
  // A cable back into its server: failures a person can recover from.
  recovery: [
    "756 / 240",
    url(new URL("./dots/docs-host.webp", import.meta.url)),
    url(new URL("./dots/docs-host-dark.webp", import.meta.url)),
  ],
  // Scales: reviews and decisions.
  review: ["560 / 524", url(new URL("./dots/review.webp", import.meta.url))],
  // A key: what is closed or blocked, and who can open it.
  access: [
    "716 / 354",
    url(new URL("./dots/docs-people.webp", import.meta.url)),
    url(new URL("./dots/docs-people-dark.webp", import.meta.url)),
  ],
  search: [
    "428 / 522",
    url(new URL("./dots/docs-search.webp", import.meta.url)),
    url(new URL("./dots/docs-search-dark.webp", import.meta.url)),
  ],
} satisfies Record<string, [ratio: string, light: string, dark?: string]>;

export type DotArtKind = keyof typeof pictures;

/**
 * Decoration for an empty state, a missing page or a recoverable error; the
 * heading and the action beside it carry the meaning. The picture is a mask
 * (`.dot-art` in styles.css) filled with the theme's `--art`, so it follows
 * light, dark, every personal theme and an organization's color without a
 * file for each. It stands still, and costs nothing until it is shown.
 */
export function DotArt({
  kind,
  className,
}: {
  kind: DotArtKind;
  className?: string;
}) {
  const [ratio, light, dark = light]: [string, string, string?] =
    pictures[kind];
  return (
    <span
      aria-hidden="true"
      data-illustration={kind}
      className={cn("dot-art", className)}
      style={
        {
          "--dots": light,
          "--dots-dark": dark,
          "--dots-ratio": ratio,
        } as CSSProperties
      }
    />
  );
}
