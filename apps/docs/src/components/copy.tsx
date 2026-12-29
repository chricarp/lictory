"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

/**
 * Copies the text of an element, or the file at `href`, and says so: on the
 * button for a moment, and to assistive technology once. A browser can refuse
 * the clipboard; then the text is selected, or the file linked, to copy by
 * hand.
 */
export function CopyButton({
  from,
  href,
  label,
  children,
  done,
  className,
}: {
  children?: ReactNode;
  /** The name of a button without text. */
  label?: string;
  /** What to announce: "Page copied as Markdown". */
  done: string;
  className?: string;
} & (
  | { /** An element's id. */ from: string; href?: never }
  | { href: string; from?: never }
)) {
  const [state, setState] = useState<"copied" | "failed">();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    const source = from ? document.getElementById(from) : null;
    try {
      if (!navigator.clipboard) throw new Error("No clipboard");
      if (href) {
        const file = fetch(href).then(async (response) => {
          if (!response.ok) throw new Error(`${href}: ${response.status}`);
          return new Blob([await response.text()], { type: "text/plain" });
        });
        // A refused clipboard leaves a failed download to nobody.
        file.catch(() => undefined);
        // Safari allows the clipboard only within the click, so it takes the
        // download itself.
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": file }),
        ]);
      } else await navigator.clipboard.writeText(source!.textContent);
      setState("copied");
      timer.current = setTimeout(() => setState(undefined), 2500);
    } catch {
      if (source) getSelection()?.selectAllChildren(source);
      setState("failed");
      timer.current = setTimeout(() => setState(undefined), 10_000);
    }
  };

  const Icon = state === "copied" ? Check : Copy;
  return (
    <>
      <button
        type="button"
        data-copy=""
        className={className}
        aria-label={label}
        onClick={() => void copy()}
      >
        <Icon aria-hidden="true" />
        {children}
      </button>
      <span
        role="status"
        className={state === "failed" ? "docs-copy-failed" : "sr-only"}
      >
        {state === "copied" && done}
        {state === "failed" &&
          (href ? (
            <>
              Couldn’t copy. <a href={href}>Open the Markdown</a>
            </>
          ) : (
            "Couldn’t copy. The text is selected."
          ))}
      </span>
    </>
  );
}
