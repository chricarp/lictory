"use client";

import {
  CodeBlock,
  type CodeBlockProps,
} from "fumadocs-ui/components/codeblock";
import { useEffect, useId } from "react";

import { track } from "@lictory/core/lib/analytics/client";
import { CopyButton } from "@lictory/docs/components/copy";
import { site } from "@lictory/docs/lib/site";

// Documentation funnel events. Each one sends only controlled values: never
// the search query and never the copied text. `track` does nothing unless the
// build carries PostHog settings and PostHog has loaded (ConsentProvider).

/**
 * Fumadocs' code block with this site's copy button, which says when copying
 * failed, and a copy event on its click.
 */
export function TrackedCodeBlock({
  surface,
  command,
  label,
  ...props
}: CodeBlockProps & {
  surface: "cli" | "mdx";
  command?: string;
  /** Each code block is a region: its name tells several on a page apart. */
  label?: string;
}) {
  const title = typeof props.title === "string" ? props.title : undefined;
  const id = useId();
  return (
    <CodeBlock
      {...props}
      viewportProps={{
        id,
        "aria-label": label ?? title,
        ...props.viewportProps,
      }}
      Actions={() => (
        <div
          className="docs-code-copy"
          onClickCapture={(event) => {
            if ((event.target as Element).closest("button"))
              track(
                "code_copied",
                command ? { surface, command } : { surface },
              );
          }}
        >
          <CopyButton from={id} label="Copy code" done="Code copied" />
        </div>
      )}
    />
  );
}

const navCtas: Record<string, "github" | "website"> = {
  [site.repository]: "github",
  [site.website]: "website",
};

/**
 * Clicks on the layout's GitHub and Website links (`baseOptions`). Fumadocs
 * renders them without a click hook, so one listener matches their exact
 * addresses outside the page body, where content may link to the same URLs.
 */
export function NavCtaTracking() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link || link.closest("#nd-page")) return;
      const href = link.getAttribute("href") ?? "";
      const cta = navCtas[href];
      if (cta) track("cta_clicked", { cta, placement: "nav", href });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null;
}
