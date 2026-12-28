import { createElement, Fragment, type ReactNode } from "react";
import { lookup, type Source } from "@lictory/core/i18n/text";

type RichValue = ReactNode | ((children: ReactNode) => ReactNode);

// `tr` for text with elements inside: `rich("Read <link>the guide</link>.", {
// link: (text) => <a href="…">{text}</a> })`. Translations move the tags to
// where their language needs them.
export function rich(
  source: Source,
  values: Record<string, RichValue>,
  context?: string,
): ReactNode {
  const count = values.count;
  const text = lookup(
    source,
    typeof count === "number" ? { count } : undefined,
    context,
  );
  return createElement(Fragment, null, ...parts(text, values));
}

function parts(text: string, values: Record<string, RichValue>): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(/<(\w+)>([\s\S]*?)<\/\1>|\{(\w+)\}/g)) {
    const [whole, tag, inner, name] = match;
    const key = (tag ?? name)!;
    if (!Object.hasOwn(values, key)) continue;
    const value = values[key];
    if (match.index > at) out.push(text.slice(at, match.index));
    out.push(
      typeof value === "function"
        ? value(
            tag
              ? createElement(Fragment, null, ...parts(inner!, values))
              : null,
          )
        : value,
    );
    at = match.index + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
