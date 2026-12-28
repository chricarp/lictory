import defaultMdxComponents from "fumadocs-ui/mdx";
import { Pre } from "fumadocs-ui/components/codeblock";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import type { MDXComponents } from "mdx/types";
import type { ComponentProps } from "react";

import { TrackedCodeBlock } from "@lictory/docs/components/analytics";
import { Cli, CliReference } from "@lictory/docs/components/cli";
import { Diagram, Picture, Scene } from "@lictory/docs/components/figures";
import { Home } from "@lictory/docs/components/home";
import { retiredComponents } from "@lictory/docs/lib/markdown";

// A section heading links to itself, and that is all it holds: Fumadocs'
// copy button sat inside the heading, so a screen reader's headings list
// read "Keyboard Copy Anchor Link" for every section. The heading's own link
// is the anchor to copy.
function heading(As: "h2" | "h3" | "h4" | "h5" | "h6") {
  return function Heading({
    id,
    children,
    className,
    ...props
  }: ComponentProps<"h2">) {
    if (!id)
      return (
        <As className={className} {...props}>
          {children}
        </As>
      );
    return (
      <As
        id={id}
        className={["scroll-m-28", className].filter(Boolean).join(" ")}
        {...props}
      >
        <a data-card="" href={`#${id}`}>
          {children}
        </a>
      </As>
    );
  };
}

// Replaced by scenes and Mermaid; pages may still name them.
const retired = Object.fromEntries(
  retiredComponents.map((name) => [name, () => null]),
) as Record<(typeof retiredComponents)[number], () => null>;

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    // Fumadocs' own code block, with the copy event.
    pre: (props) => (
      <TrackedCodeBlock {...props} surface="mdx">
        <Pre>{props.children}</Pre>
      </TrackedCodeBlock>
    ),
    h2: heading("h2"),
    h3: heading("h3"),
    h4: heading("h4"),
    h5: heading("h5"),
    h6: heading("h6"),
    Step,
    Steps,
    Tab,
    Tabs,
    Cli,
    CliReference,
    // lib/mdx/rehype-figures.ts writes these two from Markdown.
    Picture,
    Diagram,
    Scene,
    Home,
    ...retired,
    ...components,
  } satisfies MDXComponents;
}

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
