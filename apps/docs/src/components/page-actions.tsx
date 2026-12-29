"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";

import { CopyButton } from "@lictory/docs/components/copy";

/**
 * Beside a page's title: its text for an assistant. The links are ordinary
 * links in the exported page; the button only shows and hides them.
 */
export function PageActions({
  markdown,
  links,
}: {
  /** The page's Markdown twin, `/<page>.md`. */
  markdown: string;
  links: { label: string; href: string }[];
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={root} className="docs-actions">
      <CopyButton href={markdown} done="Page copied as Markdown">
        Copy page
      </CopyButton>
      <button
        ref={trigger}
        type="button"
        aria-label="Open this page in"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <ChevronDown aria-hidden="true" />
      </button>
      <ul id={id} hidden={!open}>
        {links.map(({ label, href }) => (
          <li key={label} data-local={href.startsWith("/") ? "" : undefined}>
            <a
              href={href}
              onClick={() => setOpen(false)}
              {...(href.startsWith("/")
                ? {}
                : { target: "_blank", rel: "noreferrer noopener" })}
            >
              {label}
              {!href.startsWith("/") && <ArrowUpRight aria-hidden="true" />}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
