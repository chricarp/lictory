"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

/**
 * Copies a text, or the file at `href`, and says so: on the button for a
 * moment, and to assistive technology once.
 */
export function CopyButton({
  text,
  href,
  children,
  done,
  className,
}: {
  children: ReactNode;
  /** What to announce: "Page copied as Markdown". */
  done: string;
  className?: string;
} & ({ text: string; href?: never } | { href: string; text?: never })) {
  const [state, setState] = useState<"copied" | "failed">();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    try {
      if (href) {
        const file = fetch(href).then(async (response) => {
          if (!response.ok) throw new Error(`${href}: ${response.status}`);
          return new Blob([await response.text()], { type: "text/plain" });
        });
        // Safari allows the clipboard only within the click, so it takes the
        // download itself.
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": file }),
        ]);
      } else await navigator.clipboard.writeText(text!);
      setState("copied");
    } catch {
      setState("failed");
    }
    timer.current = setTimeout(() => setState(undefined), 2500);
  };

  const Icon = state === "copied" ? Check : Copy;
  return (
    <>
      <button type="button" className={className} onClick={() => void copy()}>
        <Icon aria-hidden="true" />
        {children}
      </button>
      <span role="status" className="sr-only">
        {state === "copied" && done}
        {state === "failed" && "Copying failed. Open the page as Markdown."}
      </span>
    </>
  );
}
